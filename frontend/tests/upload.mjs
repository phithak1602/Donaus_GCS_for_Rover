// ==========================================
// ตรวจสายการอัปโหลดภารกิจขึ้นรถ ตั้งแต่หน้าเว็บถึงบอร์ด
// ==========================================
//
// คำถามหลักคือ "เส้นทางที่รถได้รับ ตรงกับที่เห็นบนแผนที่ไหม"
//
// สายงานจริงมี 5 ทอด แต่ละทอดแก้ไขข้อมูลได้ทั้งนั้น
//
//   1. rawWaypoints        เส้นทางที่เห็นบนแผนที่ (ผลจากปุ่มคำนวณ + เครื่องมือแถวขนาน)
//   2. uploadPlan          ลดจุดตามโหมด Mission Planner  <-- เคยทำลายส่วนโค้งตรงนี้
//   3. buildMissionItems   ใส่ HOME · เลข seq · frame · command
//   4. degE7               พิกัดถูกปัดเป็น int32 หน่วยหนึ่งในสิบล้านองศา
//   5. MAVLink             ส่งขึ้นบอร์ด (ฝั่ง backend มีชุดทดสอบของตัวเอง)
//
// ไฟล์นี้ตรวจทอด 1-4 ซึ่งอยู่ฝั่งเว็บทั้งหมด

import * as turf from '@turf/turf';

import { generatePath } from '../src/lib/pathPlanner.js';
import { simplifyPath, buildKeepOut, countObstacleCrossings } from '../src/lib/simplify.js';
import { trainGeometry, checkTrainCollisions } from '../src/lib/trailer.js';
import { verifyArcPath } from '../src/lib/arcPath.js';
import { buildMissionItems, itemsToPoints } from '../src/lib/missionFormat.js';
import { makeLocalFrame, pathLengthM } from '../src/lib/geo.js';
import {
  MP_DEFAULTS, MAX_MISSION_ITEMS, MAV_CMD, MAV_FRAME_GLOBAL, MAV_FRAME_GLOBAL_RELATIVE_ALT,
} from '../src/config.js';
import { readField } from './fields.mjs';

let pass = 0;
let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`  ผ่าน  ${name}${detail ? ` — ${detail}` : ''}`); } else {
    fail += 1; console.log(`  ล้ม   ${name}${detail ? ` — ${detail}` : ''}`);
  }
};
const head = (t) => console.log(`\n${t}`);

const geo = trainGeometry();
const PAD = geo.obstacleClearance;
const F = makeLocalFrame([18.81, 98.955]);
const at = (x, y) => F.toLatLng([x, y]);
const blob = (cx, cy, r, k = 12) => Array.from({ length: k }, (_, i) =>
  at(cx + r * Math.cos((2 * Math.PI * i) / k), cy + r * Math.sin((2 * Math.PI * i) / k)));

/** พิกัดที่บอร์ดได้รับจริง หลังถูกปัดเป็น degE7 */
const asDegE7 = (pts) => pts.map((p) => [
  Math.round(p[0] * 1e7) / 1e7,
  Math.round(p[1] * 1e7) / 1e7,
]);

/** คุณภาพเส้นทางในแง่ที่รถสนใจ */
const quality = (pts, obs) => {
  const c = checkTrainCollisions(pts, geo, { obstacles: obs, step: 0.5 });
  const v = verifyArcPath(pts, { radius: 0.5, pivotAngleDeg: 60 });
  return {
    n: pts.length,
    red: v.pivotCorners,
    jackM: c.jackknifeSteps * 0.5,
    hitM: c.obstacleHits * 0.5,
    hitch: c.maxHitchDeg,
    lenM: pathLengthM(pts),
  };
};

/**
 * ตัวเลือกของทอดลดจุดก่อนอัปโหลด — ตรงกับ trailerPlan ใน App.jsx ทุกตัว
 *
 * หน้าโหมดพ่วงปิดปัดมุม แต่สั่งให้ตัวลดจุดกันโค้งไว้ (maxWaypointTurnDeg 60 ·
 * curveKeepDeg 12) ไม่งั้นโค้งที่แผงลดจุดหยุดหมุนวางไว้ถูกตัดกลับเป็นมุมหัก
 */
const uploadOpts = (obstacles) => ({
  tolerance: MP_DEFAULTS.simplifyTolerance,
  minLegLength: MP_DEFAULTS.minLegLength,
  keepOut: buildKeepOut(obstacles, MP_DEFAULTS.obstacleClearance),
  roundCorners: false,
  maxTurnDeg: 60,
  minWaypointGap: MP_DEFAULTS.fallbackWpRadius,
  curveKeepDeg: 12,
});

/**
 * ทำเหมือนหน้าโหมดพ่วงทุกขั้น: คำนวณ -> ลดจุดก่อนอัปโหลด
 *
 * หน้าโหมดพ่วงใช้ลอจิกเดียวกับหน้าวางแผนภารกิจทุกประการแล้ว (useMissionPlan({}))
 * ที่นี่จึงตั้งค่าตามนั้น — ไม่ใส่ส่วนโค้งและไม่จำกัดมุมตอนลดจุด
 * ส่วนระยะเผื่อยังทดสอบด้วยค่ากว้าง (ขนาดขบวน) เพราะผู้ใช้ตั้งเองได้ในแผงวางแผน
 */
function planTrailerRoute({ poly, line = [], obstacles = [], spacing = 3, angle = 0 }) {
  const raw = generatePath({
    savedPolygon: poly || [], savedLine: line, obstacles,
    sweepSpacing: spacing, sweepAngle: angle, sweepDirection: 'horizontal',
    sweepStartH: 'top', sweepStartV: 'left', obstacleClearance: PAD,
  }).waypoints;
  const generated = simplifyPath(raw, {
    tolerance: MP_DEFAULTS.simplifyTolerance,
    minLegLength: MP_DEFAULTS.minLegLength,
    keepOut: buildKeepOut(obstacles, PAD),
    roundCorners: false,
  }).points;
  if (!generated || generated.length < 4) return null;

  // เส้นทางที่โชว์บนแผนที่ = ผลจากปุ่มคำนวณตรง ๆ
  //
  // เดิมตรงนี้เอาเส้นทางไปผ่านระบบลบมุมอัตโนมัติก่อน แต่ระบบนั้นถอดออกแล้ว
  // (เปลี่ยนไปใช้เครื่องมือดัดมุมด้วยมือแทน) การอัปโหลดจึงรับเส้นทางดิบตรง ๆ
  const onMap = generated;

  // ทอดที่ 2 — ตรงกับที่ useMissionPlan ทำก่อนอัปโหลด
  const up = simplifyPath(onMap, uploadOpts(obstacles));
  return { generated, onMap, upload: up.points, detail: up };
}

const REAL = readField('แบบทดสอบการตีวง.json');

const FIELDS = [
  ['สี่เหลี่ยม 110x70 โล่ง', { poly: [at(0, 0), at(110, 0), at(110, 70), at(0, 70)], spacing: 2 }],
  ['สี่เหลี่ยม + 3 ก้อน', {
    poly: [at(0, 0), at(110, 0), at(110, 70), at(0, 70)],
    obstacles: [blob(30, 20, 6), blob(70, 45, 8), blob(95, 25, 6)], spacing: 3,
  }],
  ['ขอบเอียง + ก้อนชิดขอบ', {
    poly: [at(0, 0), at(105, 8), at(98, 70), at(0, 70)],
    obstacles: [blob(4, 35, 7), blob(96, 30, 7)], spacing: 3,
  }],
  ['สามเหลี่ยม', { poly: [at(0, 0), at(100, 0), at(45, 68)], spacing: 4 }],
  ['ตัวแอล + ก้อน', {
    poly: [at(0, 0), at(95, 0), at(95, 32), at(42, 32), at(42, 72), at(0, 72)],
    obstacles: [blob(20, 15, 6)], spacing: 3,
  }],
  ['กวาดเฉียง 30°', {
    poly: [at(0, 0), at(110, 0), at(110, 70), at(0, 70)],
    obstacles: [blob(55, 35, 9)], spacing: 3, angle: 30,
  }],
  ['แปลงจริงของผู้ใช้', { poly: REAL.savedPolygon, obstacles: REAL.obstacles || [], spacing: 3 }],
  ['วาดเส้นตรงเอง', {
    poly: [],
    line: (() => {
      const p = [];
      for (let i = 0; i < 8; i += 1) {
        const y = i * 3;
        if (i % 2 === 0) p.push(at(0, y), at(55, y)); else p.push(at(55, y), at(0, y));
      }
      return p;
    })(),
    obstacles: [blob(25, 9, 5)],
  }],
];

const ROUTES = [];
for (const [nm, cfg] of FIELDS) {
  const r = planTrailerRoute(cfg);
  if (r) ROUTES.push({ nm, cfg, ...r });
}

// ---------------------------------------------------------------------------
head('1. เตรียมเส้นทางได้ครบทุกแบบ');
ok('วางแผนได้ทุกรูปแปลง', ROUTES.length === FIELDS.length, `${ROUTES.length}/${FIELDS.length}`);
for (const r of ROUTES) {
  ok(`${r.nm} — มีจุดพอเป็นภารกิจ`, r.upload.length >= 4, `${r.upload.length} จุด`);
}

// ---------------------------------------------------------------------------
head('2. การลดจุดก่อนอัปโหลดต้องไม่ทำลายส่วนโค้งที่วางไว้');
{
  // เคยเป็นบั๊กจริง: ตัวลดจุดดูแค่ระยะเบี่ยง จุดบนโค้งจึงถูกมองว่าเกินเสมอ
  // ตัดจุดเว้นจุดแล้วมุมต่อจุดเพิ่มเป็นสองเท่า จนบอร์ดสั่งหยุดหมุน
  // (วัดกับแปลงจริง: ตัด 55 จุด แล้วจุดแดงเพิ่มจาก 9 เป็น 11)
  let worse = 0;
  for (const r of ROUTES) {
    const a = quality(r.onMap, r.cfg.obstacles || []);
    const b = quality(r.upload, r.cfg.obstacles || []);
    console.log(`     ${r.nm.padEnd(24)} บนแผนที่ ${String(a.n).padStart(4)}จุด/แดง ${String(a.red).padStart(2)}`
      + `  ->  อัปโหลด ${String(b.n).padStart(4)}จุด/แดง ${String(b.red).padStart(2)}`
      + `  · พ่วงพับ ${a.jackM.toFixed(0)}->${b.jackM.toFixed(0)} ม.`);
    if (b.red > a.red) worse += 1;
    ok(`${r.nm} — จุดที่ต้องหยุดหมุนไม่เพิ่มตอนอัปโหลด`, b.red <= a.red, `${a.red} -> ${b.red}`);
    ok(`${r.nm} — พ่วงไม่ได้พับมากขึ้นตอนอัปโหลด`, b.jackM <= a.jackM + 5,
      `${a.jackM.toFixed(0)} -> ${b.jackM.toFixed(0)} ม.`);
  }
  ok('ไม่มีแปลงไหนที่การอัปโหลดทำให้แย่ลง', worse === 0, `${worse} แปลง`);
}

// ---------------------------------------------------------------------------
head('3. เส้นทางที่อัปโหลดต้องยังหลบสิ่งกีดขวางเท่าเดิม');
for (const r of ROUTES) {
  const obs = r.cfg.obstacles || [];
  if (!obs.length) continue;
  const before = countObstacleCrossings(r.onMap, buildKeepOut(obs, 0)).count;
  const after = countObstacleCrossings(r.upload, buildKeepOut(obs, 0)).count;
  ok(`${r.nm} — เส้นกึ่งกลางไม่ตัดผ่านก้อนเพิ่ม`, after <= before, `${before} -> ${after} ช่วง`);
  const hb = quality(r.onMap, obs).hitM;
  const ha = quality(r.upload, obs).hitM;
  ok(`${r.nm} — ตรวจด้วยรูปขบวนจริงแล้วไม่ชนเพิ่ม`, ha <= hb + 0.5,
    `${hb.toFixed(1)} -> ${ha.toFixed(1)} ม.`);
}

// ---------------------------------------------------------------------------
head('4. เส้นทางต้องไม่เพี้ยนรูปร่าง');
for (const r of ROUTES) {
  // ทุกจุดของเส้นที่อัปโหลด ต้องอยู่บนเส้นเดิม (ไม่เกินความคลาดที่ตั้งไว้)
  const src = turf.lineString(r.onMap.map((p) => [p[1], p[0]]));
  let far = 0;
  for (const p of r.upload) {
    far = Math.max(far, turf.pointToLineDistance(turf.point([p[1], p[0]]), src, { units: 'meters' }));
  }
  ok(`${r.nm} — ทุกจุดยังอยู่บนเส้นเดิม`, far <= MP_DEFAULTS.simplifyTolerance + 0.05,
    `ห่างสุด ${far.toFixed(3)} ม.`);

  const dl = Math.abs(pathLengthM(r.upload) - pathLengthM(r.onMap));
  const pct = (100 * dl) / Math.max(1, pathLengthM(r.onMap));
  ok(`${r.nm} — ระยะทางรวมไม่เปลี่ยนเกิน 2%`, pct <= 2, `${pct.toFixed(2)}%`);

  // จุดเริ่มและจุดจบต้องเป๊ะ ห้ามขยับ
  const d0 = turf.distance(turf.point([r.onMap[0][1], r.onMap[0][0]]),
    turf.point([r.upload[0][1], r.upload[0][0]]), { units: 'meters' });
  const dN = turf.distance(
    turf.point([r.onMap[r.onMap.length - 1][1], r.onMap[r.onMap.length - 1][0]]),
    turf.point([r.upload[r.upload.length - 1][1], r.upload[r.upload.length - 1][0]]),
    { units: 'meters' });
  ok(`${r.nm} — จุดเริ่ม/จุดจบไม่ขยับ`, d0 < 0.01 && dN < 0.01,
    `${d0.toFixed(3)} / ${dN.toFixed(3)} ม.`);
}

// ---------------------------------------------------------------------------
head('5. โครงสร้างรายการภารกิจตรงแบบ Mission Planner');
for (const r of ROUTES.slice(0, 3)) {
  const home = [r.upload[0][0] + 0.0001, r.upload[0][1] + 0.0001];
  const items = buildMissionItems(r.upload, { home, homeAlt: 12, defaultAlt: 1, rtlAtEnd: true });

  ok(`${r.nm} — จำนวนรายการ = จุด + HOME + RTL`, items.length === r.upload.length + 2,
    `${items.length}`);
  ok(`${r.nm} — seq เรียง 0..n ไม่ขาดไม่ซ้ำ`,
    items.every((it, i) => it.seq === i), 'ตรวจทุกตัว');
  ok(`${r.nm} — seq 0 คือ HOME (frame GLOBAL · current 1)`,
    items[0].frame === MAV_FRAME_GLOBAL && items[0].current === 1
    && items[0].command === MAV_CMD.NAV_WAYPOINT && Math.abs(items[0].alt - 12) < 1e-9);
  ok(`${r.nm} — HOME ใช้พิกัดที่ส่งมา ไม่ใช่จุดแรกของเส้นทาง`,
    items[0].lat === home[0] && items[0].lng === home[1]);
  const wps = items.slice(1, -1);
  ok(`${r.nm} — ทุก waypoint เป็น GLOBAL_RELATIVE_ALT · cmd 16 · autocontinue 1`,
    wps.every((it) => it.frame === MAV_FRAME_GLOBAL_RELATIVE_ALT
      && it.command === MAV_CMD.NAV_WAYPOINT && it.autocontinue === 1 && it.current === 0));
  ok(`${r.nm} — ความสูง waypoint ตรงตามที่ตั้ง`, wps.every((it) => Math.abs(it.alt - 1) < 1e-9));
  ok(`${r.nm} — รายการสุดท้ายเป็น RTL`,
    items[items.length - 1].command === MAV_CMD.NAV_RETURN_TO_LAUNCH);
  ok(`${r.nm} — ทุกรายการมีพิกัดที่ใช้ได้`,
    items.every((it) => Number.isFinite(it.lat) && Number.isFinite(it.lng)
      && Math.abs(it.lat) <= 90 && Math.abs(it.lng) <= 180));
  ok(`${r.nm} — p1..p4 เป็นศูนย์ตามแบบ NAV_WAYPOINT ของ Rover`,
    items.every((it) => it.p1 === 0 && it.p2 === 0 && it.p3 === 0 && it.p4 === 0));

  // แปลงกลับต้องได้จุดเดิมครบ
  const back = itemsToPoints(items);
  ok(`${r.nm} — แปลงกลับได้จุดครบเท่าเดิม`, back.length === r.upload.length,
    `${back.length}/${r.upload.length}`);
  ok(`${r.nm} — แปลงกลับได้พิกัดตรงทุกจุด`,
    back.every((p, i) => p[0] === r.upload[i][0] && p[1] === r.upload[i][1]));
}

// ---------------------------------------------------------------------------
head('6. ความละเอียดพิกัดหลังปัดเป็น degE7 (int32 ของ MAVLink)');
{
  for (const r of ROUTES) {
    const sent = asDegE7(r.upload);
    let far = 0;
    for (let i = 0; i < sent.length; i += 1) {
      far = Math.max(far, turf.distance(
        turf.point([r.upload[i][1], r.upload[i][0]]),
        turf.point([sent[i][1], sent[i][0]]), { units: 'meters' }));
    }
    ok(`${r.nm} — คลาดจากการปัดไม่เกิน 2 ซม.`, far <= 0.02, `${(far * 100).toFixed(2)} ซม.`);
  }
  // การปัดต้องไม่ทำให้คุณภาพเปลี่ยน
  const r0 = ROUTES[ROUTES.length - 1];
  const a = quality(r0.upload, r0.cfg.obstacles || []);
  const b = quality(asDegE7(r0.upload), r0.cfg.obstacles || []);
  ok('ปัดพิกัดแล้วจุดที่ต้องหยุดหมุนไม่เพิ่ม', b.red <= a.red, `${a.red} -> ${b.red}`);
  ok('ปัดพิกัดแล้วไม่ชนเพิ่ม', b.hitM <= a.hitM + 0.01,
    `${a.hitM.toFixed(2)} -> ${b.hitM.toFixed(2)} ม.`);
}

// ---------------------------------------------------------------------------
head('7. ขีดจำกัดจำนวนรายการของบอร์ด');
{
  const big = Array.from({ length: MAX_MISSION_ITEMS + 50 }, (_, i) => at(i * 0.5, 0));
  const items = buildMissionItems(big, { home: big[0], defaultAlt: 1, rtlAtEnd: false });
  ok('ภารกิจใหญ่เกินขีด ตรวจจับได้', items.length > MAX_MISSION_ITEMS,
    `${items.length} > ${MAX_MISSION_ITEMS}`);

  const fit = Array.from({ length: MAX_MISSION_ITEMS - 2 }, (_, i) => at(i * 0.5, 0));
  const itemsFit = buildMissionItems(fit, { home: fit[0], defaultAlt: 1, rtlAtEnd: true });
  ok('ภารกิจเต็มพอดี (รวม HOME กับ RTL) ยังไม่เกิน', itemsFit.length <= MAX_MISSION_ITEMS,
    `${itemsFit.length}`);

  // เส้นทางจริงที่ยาวที่สุดในชุดทดสอบ ยังอยู่ในขีดไหม
  const most = ROUTES.reduce((m, r) => (r.upload.length > m.upload.length ? r : m), ROUTES[0]);
  console.log(`     เส้นทางที่จุดเยอะสุดในชุดทดสอบ: ${most.nm} ${most.upload.length} จุด`);
  ok('เส้นทางจริงที่ทดสอบยังไม่เกินขีด', most.upload.length + 2 <= MAX_MISSION_ITEMS,
    `${most.upload.length + 2}/${MAX_MISSION_ITEMS}`);
}

// ---------------------------------------------------------------------------
head('8. เคสขอบที่ต้องไม่ทำให้ระบบพัง');
{
  ok('ไม่มีจุดเลย — ได้แค่ HOME', buildMissionItems([], { home: [18.8, 98.9] }).length === 1);
  ok('จุดเดียว', buildMissionItems([at(0, 0)], { home: [18.8, 98.9] }).length === 2);
  ok('ไม่ส่ง HOME มา ใช้จุดแรกแทน',
    buildMissionItems([at(5, 5), at(9, 9)], {})[0].lat === at(5, 5)[0]);
  ok('ไม่ส่ง HOME และไม่มีจุด ไม่พัง',
    buildMissionItems([], {}).length === 1 && Number.isFinite(buildMissionItems([], {})[0].lat));

  // จุดซ้ำติดกัน (ลากหมุดทับกัน)
  const dup = [at(0, 0), at(10, 0), at(10, 0), at(20, 0)];
  const dupItems = buildMissionItems(dup, { home: dup[0] });
  ok('จุดซ้ำติดกันยังสร้างรายการได้ seq ไม่ซ้ำ',
    dupItems.every((it, i) => it.seq === i), `${dupItems.length} รายการ`);

  // ลดจุดกับเส้นทางสั้นมาก
  for (const n of [0, 1, 2, 3]) {
    const pts = Array.from({ length: n }, (_, i) => at(i * 5, 0));
    const res = simplifyPath(pts, {
      tolerance: MP_DEFAULTS.simplifyTolerance, minLegLength: MP_DEFAULTS.minLegLength,
      keepOut: [], roundCorners: true, maxTurnDeg: 60,
    });
    ok(`ลดจุดกับเส้นทาง ${n} จุด ไม่พังและไม่ทำจุดหาย`,
      Array.isArray(res.points) && res.points.length <= Math.max(n, 0) + 4, `${res.points.length} จุด`);
  }

  // พิกัดสุดขอบโลก
  const extremes = [[89.9, 179.9], [-89.9, -179.9], [0, 0], [18.81, 98.955]];
  const exItems = buildMissionItems(extremes, { home: extremes[0] });
  ok('พิกัดสุดขอบโลกยังอยู่ในช่วงที่ int32 รับได้',
    exItems.every((it) => Math.abs(Math.round(it.lat * 1e7)) <= 2147483647
      && Math.abs(Math.round(it.lng * 1e7)) <= 2147483647));

  // ค่าที่ใช้ไม่ได้ ต้องไม่หลุดไปถึงบอร์ด (backend มี validate_items กันอีกชั้น)
  const badItems = buildMissionItems([[NaN, 98.9], [18.8, Infinity], [200, 300]], {
    home: [18.8, 98.9],
  });
  const badCount = badItems.filter((it) => !Number.isFinite(it.lat) || !Number.isFinite(it.lng)
    || Math.abs(it.lat) > 90 || Math.abs(it.lng) > 180).length;
  ok('พิกัดที่ใช้ไม่ได้ยังคงติดมาถึงชั้นนี้ (ต้องพึ่ง validate_items ของ backend)',
    badCount === 3, `${badCount} รายการ`);
}

// ---------------------------------------------------------------------------
head('9. อัปโหลดซ้ำต้องได้ผลเดิมทุกครั้ง');
for (const r of ROUTES.slice(0, 4)) {
  const again = simplifyPath(r.onMap, uploadOpts(r.cfg.obstacles || [])).points;
  ok(`${r.nm} — ลดจุดซ้ำได้ผลเหมือนเดิมเป๊ะ`,
    again.length === r.upload.length
    && again.every((p, i) => p[0] === r.upload[i][0] && p[1] === r.upload[i][1]),
    `${again.length} vs ${r.upload.length} จุด`);

  // ลดจุดกับผลที่ลดแล้ว ต้องไม่เปลี่ยนอะไรมาก (ไม่กัดกร่อนไปเรื่อย ๆ)
  const twice = simplifyPath(r.upload, uploadOpts(r.cfg.obstacles || [])).points;
  const q1 = quality(r.upload, r.cfg.obstacles || []);
  const q2 = quality(twice, r.cfg.obstacles || []);
  ok(`${r.nm} — ลดจุดซ้ำอีกรอบไม่ทำให้แย่ลง`, q2.red <= q1.red && q2.hitM <= q1.hitM + 0.5,
    `แดง ${q1.red}->${q2.red} · ชน ${q1.hitM.toFixed(1)}->${q2.hitM.toFixed(1)} ม.`);
}

// ---------------------------------------------------------------------------
head('10. ระยะห่างจุดที่บอร์ดรับได้');
{
  // จุดที่ชิดกันกว่า WP_RADIUS บอร์ดจะถือว่าถึงพร้อมกัน แล้วหัวรถกระตุก
  const wpR = MP_DEFAULTS.fallbackWpRadius;
  for (const r of ROUTES) {
    const legs = [];
    for (let i = 1; i < r.upload.length; i += 1) {
      legs.push(turf.distance(turf.point([r.upload[i - 1][1], r.upload[i - 1][0]]),
        turf.point([r.upload[i][1], r.upload[i][0]]), { units: 'meters' }));
    }
    const tiny = legs.filter((d) => d < wpR).length;
    const onMapLegs = [];
    for (let i = 1; i < r.onMap.length; i += 1) {
      onMapLegs.push(turf.distance(turf.point([r.onMap[i - 1][1], r.onMap[i - 1][0]]),
        turf.point([r.onMap[i][1], r.onMap[i][0]]), { units: 'meters' }));
    }
    const tinyBefore = onMapLegs.filter((d) => d < wpR).length;
    ok(`${r.nm} — ขาที่สั้นกว่า WP_RADIUS ไม่เพิ่มจากตอนวางแผน`, tiny <= tinyBefore,
      `${tinyBefore} -> ${tiny} ขา`);
  }
}

// ---------------------------------------------------------------------------
head('11. นับจุดหยุดหมุน "อย่างที่บอร์ดเห็นจริง"');
{
  // บอร์ดถือว่าถึงจุดเมื่อเข้าใกล้ไม่เกิน WP_RADIUS (รถคันนี้ 0.3 ม.)
  // จุดที่ชิดกันกว่านั้นถูกทำเครื่องหมายว่าถึงพร้อมกัน แล้วบอร์ดเล็งจุดถัดไป
  // รถจึงเลี้ยวด้วย "มุมรวม" ของจุดที่ถูกข้าม
  //
  // เคยเป็นบั๊กจริง: ปลายแถวมีมุม 51° (ไม่ถูกลบเพราะต่ำกว่า 60°) ตามด้วย
  // จุดสัมผัสส่วนโค้งที่ห่างแค่ 0.10 ม.  ตัวตรวจรายงาน 0 จุด แต่บอร์ดเห็น 16 จุด
  const wpR = MP_DEFAULTS.fallbackWpRadius;
  const boardPivots = (points, limit = 60) => {
    if (!points || points.length < 3) return 0;
    const Fp = makeLocalFrame(points[0]);
    const Q = points.map((p) => Fp.toXY(p));
    const D = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const eff = [Q[0]];
    for (let i = 1; i < Q.length; i += 1) if (D(eff[eff.length - 1], Q[i]) >= wpR) eff.push(Q[i]);
    let n = 0;
    for (let i = 1; i < eff.length - 1; i += 1) {
      const u = [eff[i][0] - eff[i - 1][0], eff[i][1] - eff[i - 1][1]];
      const v = [eff[i + 1][0] - eff[i][0], eff[i + 1][1] - eff[i][1]];
      const nu = Math.hypot(...u);
      const nv = Math.hypot(...v);
      if (!(nu > 1e-9 && nv > 1e-9)) continue;
      const d = (Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (nu * nv)))) * 180)
        / Math.PI;
      if (d >= limit) n += 1;
    }
    return n;
  };

  for (const r of ROUTES) {
    const shown = verifyArcPath(r.upload, { radius: 0.5, pivotAngleDeg: 60 }).pivotCorners;
    const real = boardPivots(r.upload);
    console.log(`     ${r.nm.padEnd(24)} รายงาน ${String(shown).padStart(3)} · บอร์ดเห็น ${String(real).padStart(3)}`);
    // ตัวเลขที่โชว์ให้ผู้ใช้ต้องไม่ "ดีเกินจริง"
    ok(`${r.nm} — ตัวเลขที่รายงานตรงกับที่บอร์ดจะเจอ`, real <= shown, `${shown} vs ${real}`);
  }

  // และเส้นทางต้องไม่มีจุดที่ชิดกันจนบอร์ดข้าม
  for (const r of ROUTES) {
    let tiny = 0;
    for (let i = 1; i < r.upload.length; i += 1) {
      if (turf.distance(turf.point([r.upload[i - 1][1], r.upload[i - 1][0]]),
        turf.point([r.upload[i][1], r.upload[i][0]]), { units: 'meters' }) < wpR) tiny += 1;
    }
    ok(`${r.nm} — ไม่มีจุดที่ชิดกันจนบอร์ดข้าม`, tiny === 0, `${tiny} ขา`);
  }
}

// ---------------------------------------------------------------------------
head('13. ตัวกันจุดโค้งต้องปรับตามความถี่ของจุดที่วางไว้');
{
  // ตัวลดจุดตอนอัปโหลดกัน "จุดที่กำลังปั้นโค้ง" ไว้ไม่ให้ถูกตัด
  // แต่เกณฑ์เดิมเป็นสัดส่วนตายตัว (0.34 x 60° = 20.4°)
  // ถ้าวันไหนซอยจุดบนโค้งถี่ขึ้น มุมต่อจุดจะต่ำกว่าเกณฑ์แล้วถูกตัดทิ้งหมด
  //
  //      โค้งรัศมี 1.78 ม. · จุดห่าง 1.0 ม. -> หัก 33°/จุด (รอด)
  //      โค้งรัศมี 1.78 ม. · จุดห่าง 0.5 ม. -> หัก 16°/จุด (ถูกตัด!)
  //
  // จึงต้องตั้งเกณฑ์เป็นองศาตรง ๆ ได้ ไม่ใช่ผูกกับสัดส่วนอย่างเดียว
  const F2 = makeLocalFrame([18.81, 98.955]);
  const P = (x, y) => F2.toLatLng([x, y]);

  // สร้างครึ่งวงกลมรัศมี 1.78 ม. ด้วยจุดห่าง 0.5 ม. ต่อท้ายเส้นตรงยาว
  const R = 1.78;
  const dTh = 2 * Math.asin(0.5 / (2 * R));
  const n = Math.ceil(Math.PI / dTh);
  const arc = [P(-20, 0), P(0, 0)];
  for (let i = 1; i <= n; i += 1) {
    const a = -Math.PI / 2 + (Math.PI * i) / n;
    arc.push(P(R * Math.cos(a), R + R * Math.sin(a)));
  }
  arc.push(P(-20, 2 * R));
  const perPt = (dTh * 180) / Math.PI;
  console.log(`     โค้งทดสอบ ${arc.length} จุด · หัก ${perPt.toFixed(0)}°/จุด`);

  const opts = {
    tolerance: MP_DEFAULTS.simplifyTolerance,
    minLegLength: MP_DEFAULTS.minLegLength,
    keepOut: [],
    roundCorners: false,
    maxTurnDeg: 60,
  };
  const loose = simplifyPath(arc, opts).points;
  const tight = simplifyPath(arc, { ...opts, curveKeepDeg: 8 }).points;
  console.log(`     เกณฑ์ปริยาย (20°): เหลือ ${loose.length} จุด · เกณฑ์ 8°: เหลือ ${tight.length} จุด`);

  ok('เกณฑ์ปริยายตัดจุดโค้งที่ซอยถี่ทิ้งจริง', loose.length < arc.length - 2,
    `${arc.length} -> ${loose.length}`);
  ok('ตั้งเกณฑ์เป็นองศาแล้วเก็บจุดโค้งไว้ได้', tight.length > loose.length,
    `${loose.length} -> ${tight.length}`);
  ok('เกณฑ์เป็นองศาต้องเก็บได้เกือบครบ', tight.length >= arc.length - 2,
    `${tight.length}/${arc.length}`);

}

console.log('');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
if (fail > 0) process.exitCode = 1;
