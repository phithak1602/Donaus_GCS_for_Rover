// ทดสอบเส้นทางไป-กลับจุดจอด (stationRoute.js)
//
// สิ่งที่ต้องเชื่อถือได้
//   1. ไม่มีสิ่งกีดขวาง = ลากตรง ไม่อ้อมเสียเปล่า
//   2. มีสิ่งกีดขวางขวางอยู่ = ต้องอ้อม และต้องไม่ตัดผ่านก้อนเลย
//   3. ต่อแล้วเส้นทางหลัก "ต้องเหมือนเดิมทุกจุด" — ต่อหัวต่อท้ายเท่านั้น
//   4. ต่อแล้วถอดออกได้ กลับมาเป็นเส้นทางเดิมเป๊ะ ๆ
//   5. กดต่อซ้ำต้องไม่ได้ขาเชื่อมซ้อนกันสองชั้น
//   6. กรณีประหลาด (จุดจอดอยู่ในก้อน · ทับจุดแรกพอดี · ยังไม่มีเส้นทาง) ต้องไม่พัง
import * as turf from '@turf/turf';

import {
  attachStationLegs, buildStationLegs, detachStationLegs, legRangeOf, legsAttached,
  resyncStationLegs,
} from '../src/lib/stationRoute.js';
import { makeLocalFrame, distanceM, pathLengthM } from '../src/lib/geo.js';
import {
  auditPath, boardVisiblePath, buildKeepOut, countObstacleCrossings, simplifyPath,
} from '../src/lib/simplify.js';
import { buildMissionItems } from '../src/lib/missionFormat.js';
import { MAV_CMD, MAV_FRAME_GLOBAL, MAV_FRAME_GLOBAL_RELATIVE_ALT, MP_DEFAULTS } from '../src/config.js';

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  ผ่าน  ${name}`); }
  else { fail += 1; console.log(`  ล้มเหลว  ${name}${extra ? ` ${extra}` : ''}`); }
};
const head = (t) => { console.log(''); console.log(`--- ${t} ---`); };

const F = makeLocalFrame([18.79, 98.98]);
const at = (x, y) => F.toLatLng([x, y]);
/** สี่เหลี่ยมจากมุมซ้ายล่าง */
const box = (x, y, w, h) => [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h)];

/** เส้นทางภารกิจสมมติ — แถวขนานสามแถวกลางแปลง */
const MISSION = [
  at(20, 40), at(80, 40), at(80, 45), at(20, 45), at(20, 50), at(80, 50),
];

/** จุดจอดอยู่ทางซ้ายล่าง ห่างจากแปลง */
const STATION = at(5, 5);

const crossings = (pts, obs) => countObstacleCrossings(pts, buildKeepOut(obs, 0)).count;
const same = (a, b) => a.length === b.length
  && a.every((p, i) => Math.abs(p[0] - b[i][0]) < 1e-12 && Math.abs(p[1] - b[i][1]) < 1e-12);

console.log('==========================================================');
console.log('ทดสอบเส้นทางไป-กลับจุดจอด');
console.log('==========================================================');

// ---------------------------------------------------------------------------
head('1. ไม่มีสิ่งกีดขวาง — ต้องลากตรง');

const plain = buildStationLegs({ station: STATION, waypoints: MISSION, obstacles: [] });
ok('สร้างได้', plain.ok);
ok('ขาเข้าเริ่มที่จุดจอด', distanceM(plain.approach[0], STATION) < 1e-6);
ok('ขาเข้าจบที่จุดแรกของภารกิจ',
  distanceM(plain.approach[plain.approach.length - 1], MISSION[0]) < 1e-6);
ok('ขากลับเริ่มที่จุดสุดท้ายของภารกิจ', distanceM(plain.ret[0], MISSION[MISSION.length - 1]) < 1e-6);
ok('ขากลับจบที่จุดจอด', distanceM(plain.ret[plain.ret.length - 1], STATION) < 1e-6);
ok('ไม่มีจุดแทรกเกินจำเป็น', plain.approach.length === 2 && plain.ret.length === 2,
  `${plain.approach.length} / ${plain.ret.length} จุด`);
{
  const straight = distanceM(STATION, MISSION[0]);
  ok('ยาวเท่าระยะตรงพอดี', Math.abs(plain.stats.approachM - straight) < 0.01,
    `${plain.stats.approachM.toFixed(2)} เทียบกับ ${straight.toFixed(2)} ม.`);
}

// ---------------------------------------------------------------------------
head('2. มีก้อนขวางอยู่ — ต้องอ้อม');

/**
 * วางก้อนคร่อมแนวตรงระหว่างจุดจอดกับจุดแรกพอดี
 *
 * เส้นตรงจาก (5,5) ไป (20,40) พาดผ่านราว (12,22) ก้อนนี้จึงขวางเต็ม ๆ
 */
const WALL = [box(8, 16, 14, 12)];
const around = buildStationLegs({
  station: STATION, waypoints: MISSION, obstacles: WALL, clearanceM: 0.5,
});
ok('สร้างได้', around.ok);
ok('เส้นตรงเดิมตัดผ่านก้อนจริง ๆ (ยืนยันว่าโจทย์ถูก)',
  crossings([STATION, MISSION[0]], WALL) > 0);
ok('ขาเข้าไม่ตัดผ่านก้อนเลย', crossings(around.approach, WALL) === 0,
  `ตัด ${crossings(around.approach, WALL)} ช่วง`);
ok('ขากลับไม่ตัดผ่านก้อนเลย', crossings(around.ret, WALL) === 0);
ok('ขาเข้าอ้อมจริง (ยาวกว่าทางตรง)',
  around.stats.approachM > distanceM(STATION, MISSION[0]) + 0.5,
  `${around.stats.approachM.toFixed(1)} ม.`);
ok('อ้อมแล้วไม่ยาวเกินเหตุ (ไม่เกินสองเท่าของทางตรง)',
  around.stats.approachM < distanceM(STATION, MISSION[0]) * 2,
  `${around.stats.approachM.toFixed(1)} ม.`);
ok('รายงานว่าไม่มีช่วงที่ตัดก้อน', around.stats.crossings === 0);
console.log(`     ทางตรง ${distanceM(STATION, MISSION[0]).toFixed(1)} ม.`
  + ` · อ้อมแล้ว ${around.stats.approachM.toFixed(1)} ม.`
  + ` · ${around.approach.length} จุด`);

/**
 * ระยะเผื่อต้องมีผลจริง
 *
 * เผื่อกว้างขึ้น = ทางอ้อมต้องถ่างออกมากขึ้น ไม่ใช่ได้เส้นเดิมเป๊ะ ๆ
 * (เคยพลาดแบบนี้มาแล้วในตัวเดินอ้อมของเส้นทางหลัก)
 */
const wide = buildStationLegs({
  station: STATION, waypoints: MISSION, obstacles: WALL, clearanceM: 3,
});
ok('ระยะเผื่อกว้างขึ้นแล้วอ้อมกว้างขึ้นด้วย',
  wide.stats.approachM > around.stats.approachM,
  `${wide.stats.approachM.toFixed(1)} เทียบกับ ${around.stats.approachM.toFixed(1)} ม.`);
{
  // ต้องห่างจากขอบก้อนจริงอย่างน้อยตามระยะเผื่อ (หย่อนได้นิดหน่อยจากการปัดมุม)
  const ring = turf.polygon([[...WALL[0], WALL[0][0]].map((p) => [p[1], p[0]])]);
  const edge = turf.polygonToLine(ring);
  let worst = Infinity;
  wide.approach.forEach((p) => {
    const d = turf.pointToLineDistance(turf.point([p[1], p[0]]), edge, { units: 'meters' });
    if (d < worst) worst = d;
  });
  ok('ทุกจุดบนทางอ้อมห่างจากก้อนตามระยะเผื่อ', worst > 3 * 0.8, `ใกล้สุด ${worst.toFixed(2)} ม.`);
}

// ---------------------------------------------------------------------------
head('3. ต่อเข้ากับเส้นทาง — ห้ามแตะเส้นทางหลัก');

const merged = attachStationLegs(MISSION, around);
ok('เส้นทางยาวขึ้นตามจำนวนจุดที่เพิ่ม',
  merged.length === MISSION.length + (around.approach.length - 1) + (around.ret.length - 1),
  `${merged.length} จุด`);
{
  const headLen = around.approach.length - 1;
  const middle = merged.slice(headLen, headLen + MISSION.length);
  ok('เส้นทางหลักอยู่ครบทุกจุด ไม่ถูกแก้แม้แต่จุดเดียว', same(middle, MISSION));
}
ok('เริ่มที่จุดจอด', distanceM(merged[0], STATION) < 1e-6);
ok('จบที่จุดจอด', distanceM(merged[merged.length - 1], STATION) < 1e-6);
ok('ไม่มีจุดซ้ำตรงรอยต่อ',
  merged.every((p, i) => i === 0 || distanceM(p, merged[i - 1]) > 1e-9));
ok('เส้นทางรวมไม่ตัดผ่านก้อน', crossings(merged, WALL) === 0);

// ---------------------------------------------------------------------------
head('4. ถอดออกแล้วต้องได้ของเดิมเป๊ะ');

ok('รู้ว่ายังต่ออยู่', legsAttached(merged, around));
ok('รู้ว่ายังไม่ได้ต่อ', legsAttached(MISSION, around) === false);
ok('ถอดแล้วได้เส้นทางเดิมทุกจุด', same(detachStationLegs(merged, around), MISSION));
ok('ถอดของที่ไม่ได้ต่อ = ไม่เปลี่ยนอะไร', same(detachStationLegs(MISSION, around), MISSION));

/**
 * กดต่อซ้ำต้องไม่ซ้อนกันสองชั้น
 *
 * แผงจึงต้องถอดของเก่าออกก่อนเสมอ — ทดสอบลำดับที่แผงใช้จริง
 */
{
  const base = detachStationLegs(merged, around);
  const again = attachStationLegs(base, around);
  ok('ต่อซ้ำแล้วได้ผลเท่าเดิม ไม่ซ้อนชั้น', same(again, merged));
}

/** คำนวณเส้นทางใหม่ = ขาเชื่อมหลุด แผงต้องรู้ */
ok('เปลี่ยนเส้นทางแล้วรู้ว่าขาเชื่อมหลุดไปแล้ว',
  legsAttached([at(0, 0), at(1, 1), at(2, 2)], around) === false);

// ---------------------------------------------------------------------------
head('5. กรณีประหลาดต้องไม่พัง');

ok('ไม่มีจุดจอด', buildStationLegs({ waypoints: MISSION }).ok === false);
ok('จุดจอดเป็นค่าเพี้ยน', buildStationLegs({ station: [NaN, 1], waypoints: MISSION }).ok === false);
ok('ยังไม่มีเส้นทาง', buildStationLegs({ station: STATION, waypoints: [] }).ok === false);
ok('เส้นทางมีจุดเดียว', buildStationLegs({ station: STATION, waypoints: [at(1, 1)] }).ok === false);
{
  const r = buildStationLegs({ station: MISSION[0], waypoints: MISSION });
  ok('จุดจอดทับจุดแรกพอดี', r.ok && r.approach.length === 2);
}
{
  // จุดจอดจมอยู่กลางก้อน — ต้องได้เส้นทางออกมา และต้องเตือน
  const inside = buildStationLegs({
    station: at(15, 22), waypoints: MISSION, obstacles: WALL, clearanceM: 0.5,
  });
  ok('จุดจอดอยู่ในก้อน — ยังได้เส้นทาง', inside.ok && inside.approach.length >= 2);
  ok('จุดจอดอยู่ในก้อน — มีคำเตือน', inside.warnings.length > 0,
    JSON.stringify(inside.warnings));
}
{
  const many = Array.from({ length: 40 }, (_, i) => box(20 + i * 2, 20, 1, 1));
  const r = buildStationLegs({
    station: STATION, waypoints: MISSION, obstacles: many, clearanceM: 0.5,
  });
  ok('ก้อนเยอะ ๆ ก็ยังคำนวณจบ', r.ok && r.approach.length >= 2);
  ok('ก้อนเยอะ ๆ แล้วยังไม่ชน', crossings(r.approach, many) === 0);
}
{
  // ภารกิจจุดเดียวไป-กลับ (เส้นทางสั้นที่สุดที่ยังถือว่าใช้ได้)
  const two = [at(30, 30), at(31, 31)];
  const r = buildStationLegs({ station: STATION, waypoints: two });
  ok('ภารกิจสองจุดก็ต่อได้', r.ok);
  ok('ถอดคืนได้', same(detachStationLegs(attachStationLegs(two, r), r), two));
}

// ---------------------------------------------------------------------------
head('6. มุมที่ทำให้รถหยุดหมุน');

{
  /** นับมุมที่เกิน WP_PIVOT_ANGLE บนขาเชื่อมเอง (ไม่รวมรอยต่อกับเส้นทางหลัก) */
  const sharp = (pts) => {
    let n = 0;
    for (let i = 1; i < pts.length - 1; i += 1) {
      const f = makeLocalFrame(pts[i]);
      const [a, b, c] = [pts[i - 1], pts[i], pts[i + 1]].map((q) => f.toXY(q));
      const ux = b[0] - a[0]; const uy = b[1] - a[1];
      const vx = c[0] - b[0]; const vy = c[1] - b[1];
      const nu = Math.hypot(ux, uy); const nv = Math.hypot(vx, vy);
      if (!(nu > 1e-9 && nv > 1e-9)) continue;
      const t = (Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (nu * nv))))
        * 180) / Math.PI;
      if (t > 60) n += 1;
    }
    return n;
  };
  const sharpLegs = buildStationLegs({
    station: STATION, waypoints: MISSION, obstacles: WALL, clearanceM: 1.5, cornerRadiusM: 1.5,
  });
  console.log(`     ขาเข้า ${sharpLegs.approach.length} จุด`
    + ` · มุมที่ต้องหยุดหมุน ${sharp(sharpLegs.approach)} จุด`);
  ok('ทางอ้อมไม่ทิ้งมุมที่รถต้องหยุดหมุนไว้', sharp(sharpLegs.approach) === 0,
    `${sharp(sharpLegs.approach)} จุด`);
  ok('ขากลับก็เหมือนกัน', sharp(sharpLegs.ret) === 0, `${sharp(sharpLegs.ret)} จุด`);
}

// ---------------------------------------------------------------------------
head('7. จุดต้องไม่ถี่กว่า WP_RADIUS');

{
  /**
   * จุดที่ชิดกันกว่า WP_RADIUS บอร์ดถือว่าถึงพร้อมกันแล้วข้ามรวดเดียว
   * ทางอ้อมที่วางไว้จะหายไปทั้งชุด แล้วรถก็ลากตรงเข้าหาก้อน
   */
  const gaps = (pts) => {
    let n = 0;
    for (let i = 1; i < pts.length; i += 1) if (distanceM(pts[i - 1], pts[i]) < 0.3) n += 1;
    return n;
  };
  ok('ขาเข้าไม่มีจุดถี่เกินไป', gaps(around.approach) === 0, `${gaps(around.approach)} ช่วง`);
  ok('ขากลับไม่มีจุดถี่เกินไป', gaps(around.ret) === 0, `${gaps(around.ret)} ช่วง`);
}

// ---------------------------------------------------------------------------
head('8. ระยะที่รายงานต้องตรงกับเส้นจริง');

ok('ขาเข้ายาวตรงกับที่วัดได้',
  Math.abs(around.stats.approachM - pathLengthM(around.approach)) < 0.01);
ok('ขากลับยาวตรงกับที่วัดได้',
  Math.abs(around.stats.returnM - pathLengthM(around.ret)) < 0.01);
ok('นับจุดถูก',
  around.stats.approachPoints === around.approach.length
  && around.stats.returnPoints === around.ret.length);

// ---------------------------------------------------------------------------
head('9. ลากปรับเส้นทางเอง');

/**
 * จำลองสิ่งที่หน้าวางแผนทำจริงตอนผู้ใช้ลาก/ลบ/แทรกจุด
 *
 * เลขดัชนีตรงนี้พลาดง่ายมาก (หัวนับจากศูนย์ ท้ายนับถอยหลังจากปลาย) และถ้าพลาด
 * จะไปตัดจุดของงานจริงทิ้งโดยไม่มีใครรู้ จึงต้องมีชุดทดสอบคุมไว้
 */
const edit = {
  drag(waypoints, legs, idx, to) {
    const r = legRangeOf(legs);
    const next = [...waypoints];
    const last = next.length - 1;
    if (idx === 0 || idx === last) { next[0] = to; next[last] = to; } else next[idx] = to;
    return { points: next, legs: resyncStationLegs(next, legs, r.head, r.tail, { obstacles: WALL }) };
  },
  remove(waypoints, legs, idx) {
    const r = legRangeOf(legs);
    const inHead = idx < r.head;
    const h = r.head - (inHead ? 1 : 0);
    const t = r.tail - (inHead ? 0 : 1);
    const next = waypoints.filter((_, i) => i !== idx);
    return { points: next, legs: resyncStationLegs(next, legs, h, t, { obstacles: WALL }) };
  },
  insert(waypoints, legs, idx, pt) {
    const r = legRangeOf(legs);
    const inHead = idx <= r.head;
    const next = [...waypoints];
    next.splice(idx, 0, pt);
    return {
      points: next,
      legs: resyncStationLegs(next, legs, r.head + (inHead ? 1 : 0), r.tail + (inHead ? 0 : 1),
        { obstacles: WALL }),
    };
  },
};

{
  const r0 = legRangeOf(around);
  ok('บอกช่วงหัว-ท้ายได้ถูก',
    r0.head === around.approach.length - 1 && r0.tail === around.ret.length - 1,
    `หัว ${r0.head} ท้าย ${r0.tail}`);
  ok('ยังไม่ได้ต่อก็ไม่มีช่วง', legRangeOf({ ok: false }) === null);
}

{
  // ลากจุดกลางขาเข้าออกไป 5 เมตร
  const idx = 3;
  const moved = at(2, 20);
  const e = edit.drag(merged, around, idx, moved);
  ok('ลากจุดกลางขาเข้าแล้วยังนับว่าต่ออยู่', legsAttached(e.points, e.legs));
  ok('ลากแล้วเส้นทางหลักไม่ถูกแตะ',
    same(detachStationLegs(e.points, e.legs), MISSION));
  ok('ขาเชื่อมที่เก็บไว้ตรงกับเส้นทางจริง',
    distanceM(e.legs.approach[idx], moved) < 1e-9);
  ok('ระยะถูกคำนวณใหม่', Math.abs(e.legs.stats.approachM - pathLengthM(e.legs.approach)) < 0.01);
  ok('ลากแล้วยังถอดคืนได้', same(detachStationLegs(e.points, e.legs), MISSION));
}

{
  // ลากจุดจอด — ต้องขยับทั้งหัวและท้าย
  const moved = at(2, 2);
  const e = edit.drag(merged, around, 0, moved);
  ok('ลากจุดจอดแล้วขยับทั้งสองข้าง',
    distanceM(e.points[0], moved) < 1e-9
    && distanceM(e.points[e.points.length - 1], moved) < 1e-9);
  ok('ลากจุดจอดแล้วยังนับว่าต่ออยู่', legsAttached(e.points, e.legs));
  ok('ลากจุดจอดแล้วเส้นทางหลักไม่ถูกแตะ', same(detachStationLegs(e.points, e.legs), MISSION));
}

{
  // ลบจุดบนขาเข้า
  const e = edit.remove(merged, around, 2);
  ok('ลบจุดขาเข้าแล้วเส้นทางสั้นลงหนึ่งจุด', e.points.length === merged.length - 1);
  ok('ลบแล้วยังนับว่าต่ออยู่', legsAttached(e.points, e.legs));
  ok('ลบแล้วเส้นทางหลักไม่ถูกแตะ', same(detachStationLegs(e.points, e.legs), MISSION));
  ok('ช่วงหัวลดลงหนึ่ง', legRangeOf(e.legs).head === legRangeOf(around).head - 1);
}

{
  /**
   * ลบจุดบนขากลับ — ต้องใช้เคสที่ขากลับอ้อมจริง
   *
   * ในเคสก้อนเดียว เส้นตรงจาก (80,50) กลับที่จอดลอดใต้ก้อนพอดี ขากลับจึงมีแค่
   * สองจุดและไม่มีจุดให้ลบเลย  ต้องวางก้อนที่สองคร่อมแนวนั้นก่อน
   */
  const WALL2 = box(40, 22, 12, 10);
  const both = buildStationLegs({
    station: STATION, waypoints: MISSION, obstacles: [WALL[0], WALL2], clearanceM: 0.5,
  });
  const mergedBoth = attachStationLegs(MISSION, both);
  const rBoth = legRangeOf(both);
  ok('ขากลับอ้อมจริงในเคสสองก้อน', rBoth.tail >= 2, `ท้าย ${rBoth.tail} จุด`);

  const editBoth = {
    remove(waypoints, legs, idx) {
      const r = legRangeOf(legs);
      const inHead = idx < r.head;
      const next = waypoints.filter((_, i) => i !== idx);
      return {
        points: next,
        legs: resyncStationLegs(next, legs, r.head - (inHead ? 1 : 0), r.tail - (inHead ? 0 : 1),
          { obstacles: [WALL[0], WALL2] }),
      };
    },
  };
  const e = editBoth.remove(mergedBoth, both, mergedBoth.length - 2);
  ok('ลบจุดขากลับแล้วยังนับว่าต่ออยู่', legsAttached(e.points, e.legs));
  ok('ลบจุดขากลับแล้วเส้นทางหลักไม่ถูกแตะ', same(detachStationLegs(e.points, e.legs), MISSION));
  ok('ช่วงท้ายลดลงหนึ่ง', legRangeOf(e.legs).tail === rBoth.tail - 1);
  ok('ลบจุดขากลับแล้วช่วงหัวไม่เปลี่ยน', legRangeOf(e.legs).head === rBoth.head);
}

{
  // แทรกจุดใหม่กลางขาเข้า
  const e = edit.insert(merged, around, 2, at(3, 12));
  ok('แทรกจุดแล้วเส้นทางยาวขึ้นหนึ่งจุด', e.points.length === merged.length + 1);
  ok('แทรกแล้วยังนับว่าต่ออยู่', legsAttached(e.points, e.legs));
  ok('แทรกแล้วเส้นทางหลักไม่ถูกแตะ', same(detachStationLegs(e.points, e.legs), MISSION));
  ok('ช่วงหัวเพิ่มหนึ่ง', legRangeOf(e.legs).head === legRangeOf(around).head + 1);
}

{
  // แทรกจุดตรงรอยต่อกับเส้นทางหลัก (ช่วงสุดท้ายของขาเข้า)
  const r = legRangeOf(around);
  const e = edit.insert(merged, around, r.head, at(12, 35));
  ok('แทรกตรงรอยต่อยังนับเป็นขาเข้า', legRangeOf(e.legs).head === r.head + 1);
  ok('แทรกตรงรอยต่อแล้วเส้นทางหลักไม่ถูกแตะ', same(detachStationLegs(e.points, e.legs), MISSION));
}

{
  // ลากจุดเข้าไปกลางก้อน — ต้องรายงานว่าชนทันที ไม่ใช่เงียบ
  const e = edit.drag(merged, around, 3, at(15, 22));
  ok('ลากเข้าไปในก้อนแล้วรายงานว่าชน', e.legs.stats.crossings > 0,
    `${e.legs.stats.crossings} ช่วง`);
  ok('ลากเข้าไปในก้อนแล้วมีคำเตือน',
    e.legs.warnings.some((w) => w.includes('สิ่งกีดขวาง')), JSON.stringify(e.legs.warnings));
}

{
  // แก้เส้นทางแต่ไม่อัปเดตขาเชื่อม = ต้องรู้ว่าไม่ตรงกันแล้ว
  const broken = [...merged];
  broken[3] = at(2, 20);
  ok('แก้จุดแล้วไม่อัปเดตขาเชื่อม ระบบต้องรู้ว่าไม่ตรงกัน',
    legsAttached(broken, around) === false);
}

{
  // ปรับจนเหลือน้อยเกินไป ต้องไม่ยอมให้ตัดเข้าไปในงานจริง
  const kept = resyncStationLegs(merged, around, 0, 1, { obstacles: WALL });
  ok('ช่วงหัวเป็นศูนย์ = ไม่ยอมปรับ', kept === around);
  const kept2 = resyncStationLegs(merged, around, 999, 1, { obstacles: WALL });
  ok('ช่วงหัวเกินความยาวเส้นทาง = ไม่ยอมปรับ', kept2 === around);
}

// ---------------------------------------------------------------------------
head('10. ท่อส่งจุดจริง — ต้องเหมือนเส้นทางหลักทุกประการ');

/**
 * คำถามที่ต้องตอบให้ได้ด้วยตัวเลข ไม่ใช่ด้วยการอ่านโค้ด
 *   · ขาเชื่อมผ่านโหมด Mission Planner (ลดจุด) เหมือนเส้นทางหลักไหม
 *   · สิ่งที่ส่งขึ้นรถ ตรงกับเส้นที่วาดบนจอแค่ไหน
 *   · ลดจุดแล้วทางอ้อมที่ผู้ใช้ลากเองหายไปจนรถวิ่งชนก้อนไหม
 *   · จุดของขาเชื่อมกับจุดของงานจริง ส่งด้วยคำสั่งเดียวกันไหม
 */
const WPR = MP_DEFAULTS.fallbackWpRadius;
const keepOut = buildKeepOut(WALL, 0.5);
const strict = buildKeepOut(WALL, 0);

/** ลดจุดด้วยค่าชุดเดียวกับที่ useMissionPlan ใช้จริง */
const mpSimplify = (pts) => simplifyPath(pts, {
  tolerance: MP_DEFAULTS.simplifyTolerance,
  minLegLength: MP_DEFAULTS.minLegLength,
  keepOut,
  roundCorners: false,
  maxTurnDeg: 0,
  minWaypointGap: WPR,
  curveKeepDeg: 0,
}).points;

/** ระยะจากจุดถึงเส้นทางหนึ่งเส้น (เมตร) */
const distToPath = (p, path) => {
  let best = Infinity;
  for (let i = 1; i < path.length; i += 1) {
    const f = makeLocalFrame(path[i - 1]);
    const [P, A, B] = [p, path[i - 1], path[i]].map((q) => f.toXY(q));
    const vx = B[0] - A[0];
    const vy = B[1] - A[1];
    const L2 = vx * vx + vy * vy;
    let t = L2 > 1e-12 ? ((P[0] - A[0]) * vx + (P[1] - A[1]) * vy) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    best = Math.min(best, Math.hypot(P[0] - (A[0] + vx * t), P[1] - (A[1] + vy * t)));
  }
  return best;
};

{
  const up = mpSimplify(merged);
  console.log(`     จุดดิบ ${merged.length} -> ส่งจริง ${up.length}`
    + ` · ยาว ${pathLengthM(merged).toFixed(1)} -> ${pathLengthM(up).toFixed(1)} ม.`);

  ok('เส้นที่ส่งยังเริ่มที่จุดจอด', distanceM(up[0], STATION) < 1e-9);
  ok('เส้นที่ส่งยังจบที่จุดจอด', distanceM(up[up.length - 1], STATION) < 1e-9);
  ok('ลดจุดแล้วความยาวแทบไม่เปลี่ยน',
    Math.abs(pathLengthM(up) - pathLengthM(merged)) < 1,
    `${(pathLengthM(up) - pathLengthM(merged)).toFixed(2)} ม.`);

  /**
   * เส้นที่ส่งขึ้นรถต้องทาบกับเส้นที่ผู้ใช้เห็นบนจอ
   *
   * เกณฑ์คือความคลาดเคลื่อนที่ตัวลดจุดยอมให้ บวกเผื่ออีกนิดเพราะตัวลดจุด
   * คิดทีละช่วง ระยะรวมจึงเกินค่าที่ตั้งไว้ได้เล็กน้อย
   */
  let worst = 0;
  merged.forEach((p) => { worst = Math.max(worst, distToPath(p, up)); });
  console.log(`     เส้นที่ส่งเบี่ยงจากเส้นบนจอสูงสุด ${worst.toFixed(3)} ม.`);
  ok('รถวิ่งตามเส้นที่เห็นบนจอ (เบี่ยงไม่เกินเกณฑ์ลดจุด)',
    worst <= MP_DEFAULTS.simplifyTolerance * 1.5, `${worst.toFixed(3)} ม.`);

  ok('ลดจุดแล้วไม่ตัดผ่านก้อน', countObstacleCrossings(up, strict).count === 0);
  /**
   * ด่านที่สำคัญที่สุด: สิ่งที่ "บอร์ดวิ่งจริง"
   *
   * บอร์ดข้ามจุดที่เข้าใกล้กว่า WP_RADIUS ถ้าจุดที่ถูกข้ามคือจุดที่วางไว้เพื่ออ้อมก้อน
   * รถจะลากตรงเข้าหาก้อนทันที และบอร์ดไม่รู้จักสิ่งกีดขวางเลย
   */
  ok('เส้นที่บอร์ดวิ่งจริงก็ไม่ตัดผ่านก้อน',
    countObstacleCrossings(boardVisiblePath(up, WPR), strict).count === 0);
  ok('ไม่มีคำเตือนเรื่องจุดถี่เกินไป',
    !auditPath(up, { wpRadius: WPR }).some((w) => w.includes('ถี่')),
    JSON.stringify(auditPath(up, { wpRadius: WPR })));
}

{
  /**
   * ทางอ้อมที่ผู้ใช้ลากเองต้องรอดจากตัวลดจุด
   *
   * ทดสอบหลายระยะ รวมถึงเฉียดขอบก้อนแค่ 0.6 ม. ซึ่งเป็นระยะที่ตัวลดจุด
   * อยากตัดมุมทิ้งที่สุด
   */
  [3.0, 1.0, 0.6].forEach((gap) => {
    const manual = [STATION, at(8 - gap, 14), at(8 - gap, 30), at(8 - gap, 41), ...MISSION];
    const up = mpSimplify(manual);
    const cRaw = countObstacleCrossings(manual, strict).count;
    const cUp = countObstacleCrossings(up, strict).count;
    const cBoard = countObstacleCrossings(boardVisiblePath(up, WPR), strict).count;
    console.log(`     ลากอ้อมห่างขอบ ${gap} ม. : ${manual.length} -> ${up.length} จุด`
      + ` · ทะลุ ดิบ ${cRaw} / ส่งจริง ${cUp} / บอร์ด ${cBoard}`);
    ok(`ลากอ้อมห่างขอบ ${gap} ม. — ลดจุดแล้วยังไม่ชน`, cUp === 0 && cBoard === 0);
  });

  // จุดที่ลากออกไปไกล ๆ ต้องไม่ถูกตัดทิ้ง
  const dragged = [...merged];
  dragged[3] = at(2, 20);
  const up = mpSimplify(dragged);
  ok('จุดที่ผู้ใช้ลากเองไม่ถูกตัดทิ้ง',
    up.some((p) => distanceM(p, dragged[3]) < 1e-9));
}

{
  // รายการภารกิจที่ส่งขึ้นรถ
  const up = mpSimplify(merged);
  const items = buildMissionItems(up, { home: STATION, defaultAlt: MP_DEFAULTS.defaultAlt });
  ok('มี HOME เป็นบรรทัดแรก (seq 0)',
    items[0].seq === 0 && items[0].frame === MAV_FRAME_GLOBAL);
  ok('จำนวนบรรทัด = จุดที่ส่ง + HOME', items.length === up.length + 1);
  const body = items.slice(1);
  ok('ทุกจุดใช้คำสั่งเดียวกันทั้งเส้น (ขาเชื่อมไม่ได้ถูกส่งแบบพิเศษ)',
    body.every((it) => it.command === MAV_CMD.NAV_WAYPOINT
      && it.frame === MAV_FRAME_GLOBAL_RELATIVE_ALT));
  ok('จุดแรกหลัง HOME คือจุดจอด',
    Math.abs(body[0].lat - STATION[0]) < 1e-9 && Math.abs(body[0].lng - STATION[1]) < 1e-9);
  ok('จุดสุดท้ายคือจุดจอด',
    Math.abs(body[body.length - 1].lat - STATION[0]) < 1e-9);
  ok('ลำดับ seq เรียงต่อเนื่อง', items.every((it, i) => it.seq === i));
}

console.log('');
// ---------------------------------------------------------------------------
head('11. เลาะนอกเขตแปลง');

/**
 * ทำไมต้องเลาะ
 *
 * ขาเชื่อมที่ลากตรงจากที่จอดไปจุดแรก มักพาดทะลุกลางแปลงซึ่งเป็นพื้นที่งาน
 * ที่เส้นทางหลักวางรอยไว้แล้ว รอยวิ่งเข้า-ออกจึงไปตัดขวางรอยงาน
 * และลากแก้เองยากเพราะเส้นพันกันอยู่กลางกองเส้นทางหลัก
 */
const BOX = [at(10, 10), at(90, 10), at(90, 60), at(10, 60)];
const INBOX = [at(20, 20), at(80, 20), at(80, 25), at(20, 25), at(20, 30), at(80, 30)];
const boxPoly = turf.polygon([[...BOX, BOX[0]].map((p) => [p[1], p[0]])]);

/** ความยาวของเส้นทางช่วงที่อยู่ในเขตแปลง (เมตร) */
const insideLen = (pts) => {
  let m = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1];
    const b = pts[i];
    const n = 20;
    let hit = 0;
    for (let k = 0; k <= n; k += 1) {
      const p = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
      if (turf.booleanPointInPolygon(turf.point([p[1], p[0]]), boxPoly)) hit += 1;
    }
    m += (distanceM(a, b) * hit) / (n + 1);
  }
  return m;
};

const legsAt = (st, avoid, extra = {}) => buildStationLegs({
  station: st, waypoints: INBOX, polygon: BOX, obstacles: [],
  clearanceM: 0.5, cornerRadiusM: 1.5, avoidField: avoid, ...extra,
});

/**
 * ที่จอดแต่ละมุมของแปลง ต้องทับแปลงน้อยลงทุกตำแหน่ง
 *
 * 20 ม. ที่เหลือคือช่วงเข้า-ออกที่เลี่ยงไม่ได้ เพราะจุดแรกกับจุดสุดท้ายของ
 * ภารกิจอยู่ลึกเข้าไปจากขอบแปลง 10 ม. อยู่แล้ว
 */
[
  ['เหนือแปลง ตรงข้ามจุดแรก', at(50, 95)],
  ['ใต้แปลง ใกล้จุดแรก', at(50, -20)],
  ['มุมซ้ายล่าง', at(-10, -10)],
  ['ไกลทางขวา', at(200, 35)],
].forEach(([label, st]) => {
  const off = legsAt(st, false);
  const on = legsAt(st, true);
  const inOff = insideLen(off.approach) + insideLen(off.ret);
  const inOn = insideLen(on.approach) + insideLen(on.ret);
  const lenOff = pathLengthM(off.approach) + pathLengthM(off.ret);
  const lenOn = pathLengthM(on.approach) + pathLengthM(on.ret);
  console.log(`     ${label.padEnd(24)} ทับแปลง ${inOff.toFixed(0).padStart(3)} -> ${inOn.toFixed(0).padStart(3)} ม.`
    + ` · ยาว ${lenOff.toFixed(0).padStart(4)} -> ${lenOn.toFixed(0).padStart(4)} ม.`);
  ok(`${label} — ทับเขตแปลงน้อยลง`, inOn < inOff - 5, `${inOff.toFixed(0)} -> ${inOn.toFixed(0)} ม.`);
  ok(`${label} — เหลือเฉพาะช่วงเข้า-ออก`, inOn < 25, `${inOn.toFixed(0)} ม.`);
  ok(`${label} — ไม่ยาวเกินสามเท่า`, lenOn <= lenOff * 3, `${(lenOn / lenOff).toFixed(2)} เท่า`);
  /** เลาะแล้วต้องไม่แลกมาด้วยมุมที่รถต้องหยุดหมุนเพิ่ม */
  ok(`${label} — ไม่เพิ่มจุดหยุดหมุนบนขาเชื่อม`, on.stats.pivotStops <= off.stats.pivotStops,
    `${off.stats.pivotStops} -> ${on.stats.pivotStops}`);
  ok(`${label} — ยังเริ่มและจบที่จุดจอด`,
    distanceM(on.approach[0], st) < 1e-6
    && distanceM(on.ret[on.ret.length - 1], st) < 1e-6);
  ok(`${label} — ยังต่อกับเส้นทางหลักที่จุดเดิม`,
    distanceM(on.approach[on.approach.length - 1], INBOX[0]) < 1e-6
    && distanceM(on.ret[0], INBOX[INBOX.length - 1]) < 1e-6);
});

/** ที่จอดอยู่ในแปลงเสียเอง = ไม่มีอะไรให้อ้อม ต้องได้เส้นเดิม */
{
  const inside = at(50, 35);
  const off = legsAt(inside, false);
  const on = legsAt(inside, true);
  ok('ที่จอดอยู่ในแปลง — ไม่อ้อมให้เสียเที่ยว',
    Math.abs(pathLengthM(on.approach) - pathLengthM(off.approach)) < 0.01);
}

/** ไม่ได้วาดกรอบแปลงไว้ = ทำแบบเดิมทุกประการ */
{
  const noPoly = buildStationLegs({
    station: at(50, 95), waypoints: INBOX, obstacles: [], clearanceM: 0.5, avoidField: true,
  });
  const off = legsAt(at(50, 95), false);
  ok('ไม่มีกรอบแปลง — ทำแบบเดิม',
    Math.abs(pathLengthM(noPoly.approach) - pathLengthM(off.approach)) < 0.01);
}

/**
 * อ้อมแล้วไกลเกินเกณฑ์ ต้องถอยไปใช้ทางตรงพร้อมบอกเหตุผล
 *
 * ตั้งเกณฑ์ไว้ต่ำ ๆ เพื่อบังคับให้เข้าเงื่อนไข จะได้ทดสอบทางถอยได้จริง
 */
{
  const r = legsAt(at(50, 95), true, { aroundFieldMaxRatio: 1.05 });
  const off = legsAt(at(50, 95), false);
  ok('อ้อมไกลเกินเกณฑ์ — ถอยไปใช้ทางตรง',
    Math.abs(pathLengthM(r.approach) - pathLengthM(off.approach)) < 0.01,
    `${pathLengthM(r.approach).toFixed(1)} เทียบกับ ${pathLengthM(off.approach).toFixed(1)} ม.`);
  ok('อ้อมไกลเกินเกณฑ์ — บอกเหตุผลด้วย',
    r.warnings.some((w) => w.includes('เลาะนอกเขตแปลง')), JSON.stringify(r.warnings));
}

/** ปิดสวิตช์แล้วต้องได้พฤติกรรมเดิมเป๊ะ */
{
  const on = legsAt(at(-10, -10), true);
  const off = legsAt(at(-10, -10), false);
  ok('ปิดสวิตช์แล้วต่างจากเปิดจริง', pathLengthM(on.approach) !== pathLengthM(off.approach));
  ok('ปิดสวิตช์แล้วได้ทางตรงสองจุด', off.approach.length === 2);
}

/** มีก้อนขวางอยู่นอกแปลงด้วย ต้องอ้อมทั้งสองอย่าง */
{
  const wall = [box(92, 20, 10, 20)];   // ขวางทางเลาะฝั่งขวา
  const r = buildStationLegs({
    station: at(130, 30), waypoints: INBOX, polygon: BOX, obstacles: wall,
    clearanceM: 0.5, cornerRadiusM: 1.5, avoidField: true,
  });
  ok('มีก้อนนอกแปลง — ยังสร้างได้', r.ok);
  ok('มีก้อนนอกแปลง — ไม่ตัดผ่านก้อน', crossings(r.approach, wall) === 0,
    `${crossings(r.approach, wall)} ช่วง`);
  ok('มีก้อนนอกแปลง — ทับแปลงน้อย', insideLen(r.approach) < 25,
    `${insideLen(r.approach).toFixed(0)} ม.`);
}

// ---------------------------------------------------------------------------
head('12. ไต่ขอบแปลง ไม่ลากตัดที่โล่ง');

/**
 * ทำไมต้องไต่ขอบ
 *
 * ตัวเดินอ้อมแนบรูปจะเบี่ยงเฉพาะตอนเส้นตรงชนก้อน ที่เหลือลากตรง เส้นที่ได้จึง
 * พาดกลางที่โล่งห่างขอบแปลงไปไกล แล้วค่อยเฉียดเข้ามุมเดียว ซึ่งเดาทางยาก
 * และลากปรับเองลำบาก  ไต่ขอบทำให้เส้นอยู่ที่เดิมทุกครั้งและลากทีละจุดได้ง่าย
 */
{
  const boxEdge = turf.polygonToLine(boxPoly);
  /** ระยะจากขอบแปลงของทุกจุดที่อยู่นอกแปลง (ข้ามจุดแรกที่เป็นที่จอด) */
  const edgeDist = (pts) => pts.slice(1)
    .filter((p) => !turf.booleanPointInPolygon(turf.point([p[1], p[0]]), boxPoly))
    .map((p) => turf.pointToLineDistance(turf.point([p[1], p[0]]), boxEdge,
      { units: 'meters' }));

  [
    ['เหนือแปลง', at(50, 95)],
    ['ใต้แปลง', at(50, -20)],
    ['มุมซ้ายล่าง', at(-10, -10)],
    ['ไกลทางขวา', at(200, 35)],
  ].forEach(([label, st]) => {
    const r = legsAt(st, true);
    const ds = edgeDist(r.approach);
    const avg = ds.reduce((a, b) => a + b, 0) / Math.max(1, ds.length);
    const far = ds.filter((d) => d > 3).length;
    console.log(`     ${label.padEnd(14)} จุดนอกแปลง ${String(ds.length).padStart(3)}`
      + ` · ห่างขอบเฉลี่ย ${avg.toFixed(2)} ม.`
      + ` · ห่างเกิน 3 ม. ${far} จุด · จุดรวม ${r.approach.length}`);
    /**
     * ระยะเผื่อที่ตั้งไว้คือ 0.5 ม. มุมมนของวงที่ขยายทำให้บางจุดห่างได้ถึง 2 ม.
     * แต่ค่าเฉลี่ยต้องเกาะอยู่แถวระยะเผื่อ ไม่ใช่ลอยกลางที่โล่ง
     */
    ok(`${label} — ไต่ชิดขอบจริง (เฉลี่ยไม่เกิน 2 ม.)`, avg <= 2, `${avg.toFixed(2)} ม.`);
    ok(`${label} — ไม่มีจุดลอยห่างขอบเกิน 3 ม.`, far === 0, `${far} จุด`);
    ok(`${label} — ไม่ล้ำเข้าเขตแปลงระหว่างไต่`,
      insideLen(r.approach) < 25, `${insideLen(r.approach).toFixed(0)} ม.`);
    /** ไต่ขอบต้องไม่แลกมาด้วยจุดเยอะจนกินหน่วยความจำภารกิจ */
    ok(`${label} — จำนวนจุดไม่บาน`, r.approach.length <= 40, `${r.approach.length} จุด`);
    ok(`${label} — ไม่มีมุมที่รถต้องหยุดหมุนบนขาเชื่อม`, r.stats.pivotStops === 0,
      `${r.stats.pivotStops} จุด`);
  });
}

console.log('==========================================================');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('==========================================================');
process.exit(fail > 0 ? 1 : 0);
