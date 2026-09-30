// ทดสอบระบบแก้ไขเส้นทางเอง (lib/pathEdit.js) + การต่อสายเข้าหน้าเว็บ
//
// สิ่งที่ผู้ใช้ขอ: "คำนวณเส้นทางแล้วอยากปรับเองไม่ให้มุมเกินองศา"
//
// สัญญาที่ต้องเชื่อถือได้
//   1. ชี้จุดที่เกินได้ถูกตำแหน่ง และไม่ซ้ำจุดเดิมหลายรายการ
//   2. คำสั่งซ่อมทุกตัว ถ้าบอกว่า "ทำได้" ต้องไม่ทำให้แย่ลง (ตัดผ่านก้อนเพิ่มไม่ได้)
//   3. ถ้าทำไม่ได้ต้องบอกเหตุผล ไม่ใช่เงียบหรือคืนเส้นทางพัง
//   4. ซ่อมแล้วจุดที่เกินต้องลดลงจริง วัดจากจุดที่ส่งขึ้นรถ
import fs from 'node:fs';
import path from 'node:path';

import { generatePath } from '../src/lib/pathPlanner.js';
import { buildRoute } from '../src/lib/routePatterns.js';
import { simplifyPath, buildKeepOut, countObstacleCrossings } from '../src/lib/simplify.js';
import { trainGeometry } from '../src/lib/trailer.js';
import { MP_DEFAULTS } from '../src/config.js';
import {
  findPathProblems, fixRoundCorner, fixLoopTurn, fixDeletePoint, turnDegAt,
  movePoint, insertPointAt, removePointAt, nudgePoint, midpointOf, legsAround,
} from '../src/lib/pathEdit.js';
import { readField, allFields } from './fields.mjs';

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  ผ่าน  ${name}`); }
  else { fail += 1; console.log(`  ล้มเหลว  ${name}${extra ? ` — ${extra}` : ''}`); }
};
const head = (t) => { console.log(''); console.log(`--- ${t} ---`); };
const code = (p) => fs.readFileSync(path.join('src', p), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '');

const geo = trainGeometry();
const field = readField('a.json');
const OBS = field.obstacles || [];

const uploadOf = (pts, clearance) => simplifyPath(pts, {
  tolerance: MP_DEFAULTS.simplifyTolerance,
  minLegLength: MP_DEFAULTS.minLegLength,
  keepOut: buildKeepOut(OBS, clearance),
  roundCorners: false,
  maxTurnDeg: 60,
  minWaypointGap: MP_DEFAULTS.fallbackWpRadius,
  curveKeepDeg: 12,
}).points;

console.log('==========================================================');
console.log('แก้ไขเส้นทางเอง');
console.log('==========================================================');

// ---------------------------------------------------------------------------
head('1. หาจุดที่เกินเกณฑ์');
{
  // มุมฉาก 90° กลางที่โล่ง — ต้องเจอหนึ่งจุด ไม่ใช่หลายรายการที่จุดเดียวกัน
  const f = (x, y) => [18.8 + y / 111320, 98.97 + x / (111320 * Math.cos((18.8 * Math.PI) / 180))];
  const L = [f(0, 0), f(30, 0), f(30, 30)];
  const r = findPathProblems(L, L, {});
  ok('มุมฉากกลางที่โล่ง เจอ 1 จุด', r.problems.length === 1, `${r.problems.length} จุด`);
  ok('ชี้ไปที่จุดหักจริง (จุดที่ 2)', r.problems[0] && r.problems[0].index === 1,
    `index ${r.problems[0]?.index}`);
  ok('บอกองศาใกล้เคียงของจริง', r.problems[0] && Math.abs(r.problems[0].deg - 90) < 15,
    `${r.problems[0]?.deg.toFixed(0)}°`);

  const straight = [f(0, 0), f(20, 0), f(40, 0)];
  ok('เส้นตรงไม่มีจุดเกิน', findPathProblems(straight, straight, {}).problems.length === 0);
  ok('เส้นทางสั้นเกินไปไม่พัง', findPathProblems([f(0, 0)], [f(0, 0)], {}).problems.length === 0);
  ok('มุมเลี้ยวคำนวณตรง', Math.abs(turnDegAt(L, 1) - 90) < 1, `${turnDegAt(L, 1).toFixed(1)}°`);
}

// ---------------------------------------------------------------------------
head('2. เส้นทางจากปุ่มคำนวณจริง — ซ่อมทีละจุดแล้วดีขึ้นจริง');
{
  const CL = MP_DEFAULTS.obstacleClearance;
  const raw = generatePath({
    savedPolygon: field.savedPolygon, savedLine: [], obstacles: OBS,
    sweepSpacing: 2, sweepAngle: 0, sweepDirection: 'horizontal',
    sweepStartH: 'top', sweepStartV: 'left', obstacleClearance: CL,
  }).waypoints;
  const before = findPathProblems(raw, uploadOf(raw, CL), {});
  console.log(`     เส้นทาง ${raw.length} จุด · เกินเกณฑ์ ${before.problems.length} จุด`);
  ok('เส้นทางดิบจากปุ่มคำนวณมีจุดที่เกิน (ไม่งั้นไม่มีอะไรให้ทดสอบ)',
    before.problems.length > 3, `${before.problems.length} จุด`);

  const ctx = {
    polygon: field.savedPolygon, obstacles: OBS, clearance: CL,
    radius: 1.0, minRadius: 0.5, pivotAngleDeg: 60, wpRadius: 0.3,
  };
  const strict = buildKeepOut(OBS, 0);
  const c0 = countObstacleCrossings(uploadOf(raw, CL), strict).count;

  let roundOK = 0;
  let loopOK = 0;
  let delOK = 0;
  let worse = 0;
  before.problems.slice(0, 12).forEach((p) => {
    [['round', fixRoundCorner(raw, p.index, ctx)],
      ['loop', fixLoopTurn(raw, p.index, { ...ctx, radius: 2.5 })],
      ['delete', fixDeletePoint(raw, p.index, ctx)]].forEach(([kind, r]) => {
      if (!r.ok) {
        // ทำไม่ได้ต้องบอกเหตุผล และต้องคืนเส้นทางเดิมตัวเดิม
        if (!r.reason || r.points !== raw) worse += 1;
        return;
      }
      if (kind === 'round') roundOK += 1;
      if (kind === 'loop') loopOK += 1;
      if (kind === 'delete') delOK += 1;
      // ห้ามตัดผ่านก้อนเพิ่ม
      if (countObstacleCrossings(uploadOf(r.points, CL), strict).count > c0) worse += 1;
    });
  });
  console.log(`     จาก 12 จุดแรก: ปัดมุมได้ ${roundOK} · ตีวงได้ ${loopOK} · ลบได้ ${delOK}`);
  ok('ปัดมุมใช้ได้กับหลายจุด', roundOK >= 5, `${roundOK} จุด`);
  ok('ตีวงใช้ได้กับหลายจุด', loopOK >= 5, `${loopOK} จุด`);
  ok('ไม่มีคำสั่งไหนทำให้แย่ลง หรือคืนค่าผิดสัญญา', worse === 0, `${worse} ครั้ง`);

  // ซ่อมจริงแล้ววัดทั้งเส้น
  const target = before.problems.find((p) => fixLoopTurn(raw, p.index, { ...ctx, radius: 2.5 }).ok);
  const fixed = fixLoopTurn(raw, target.index, { ...ctx, radius: 2.5 });
  const after = findPathProblems(fixed.points, uploadOf(fixed.points, CL), {});
  console.log(`     ซ่อม 1 จุดด้วยการตีวง: ${before.problems.length} -> ${after.problems.length} จุด`);
  ok('ซ่อมแล้วจุดที่เกินลดลงจริง', after.problems.length < before.problems.length,
    `${before.problems.length} -> ${after.problems.length}`);
  ok('ซ่อมแล้วไม่ตัดผ่านก้อนเพิ่ม',
    countObstacleCrossings(uploadOf(fixed.points, CL), strict).count <= c0);
}

// ---------------------------------------------------------------------------
head('3. กรณีที่ต้องปฏิเสธ ไม่ใช่ฝืนทำ');
{
  const ctx = { polygon: field.savedPolygon, obstacles: OBS, clearance: 1.5, radius: 3.13, pivotAngleDeg: 60, wpRadius: 0.3, geo };
  const pts = [[18.80, 98.97], [18.801, 98.97], [18.802, 98.97]];
  ['round', 'loop', 'delete'].forEach((k) => {
    const r = k === 'round' ? fixRoundCorner(pts, 0, ctx)
      : k === 'loop' ? fixLoopTurn(pts, 0, ctx) : fixDeletePoint(pts, 0, ctx);
    ok(`${k}: จุดแรกของเส้นทางแก้ไม่ได้ และบอกเหตุผล`, !r.ok && !!r.reason, r.reason);
  });
  const r2 = fixDeletePoint(pts, 1, ctx);
  ok('เส้นทาง 3 จุด ลบจนเหลือ 2 จุดไม่ได้', !r2.ok && !!r2.reason, r2.reason);
  ok('ส่งค่าเพี้ยนไม่พัง', !fixRoundCorner(null, 1, ctx).ok && !fixLoopTurn([], 1, ctx).ok);
}

// ---------------------------------------------------------------------------
head('4. โหมดพ่วง — ต้องเห็นทั้งมุมหยุดหมุนและมุมพ่วงพับ');
{
  const CL = 1.5;
  const ctx0 = {
    savedPolygon: field.savedPolygon, obstacles: OBS, spacing: 2, angle: 0,
    direction: 'horizontal', startH: 'top', startV: 'left', clearance: CL, radius: 3.13,
    wpRadius: 0.3, pivotAngleDeg: 60, pageRadius: 1, pageMinRadius: 0.5, geo,
  };
  const raw = buildRoute('rows', ctx0).waypoints;
  const up = uploadOf(raw, CL);
  const withJack = findPathProblems(raw, up, { geo, checkJackknife: true });
  const noJack = findPathProblems(raw, up, { geo, checkJackknife: false });
  console.log(`     เปิดตรวจมุมพับ ${withJack.problems.length} จุด · ปิด ${noJack.problems.length} จุด`);
  ok('เปิดตรวจมุมพับแล้วเจอจุดเพิ่ม (หรือเท่าเดิมถ้าเส้นทางดีอยู่แล้ว)',
    withJack.problems.length >= noJack.problems.length);
  ok('ทุกจุดมีพิกัดและเลขจุดที่ใช้แก้ได้จริง',
    withJack.problems.every((p) => Array.isArray(p.latlng) && p.index >= 0 && p.index < raw.length));
  ok('เรียงตามลำดับที่รถวิ่งผ่าน',
    withJack.problems.every((p, i, a) => i === 0 || p.t >= a[i - 1].t));
  ok('ไม่มีสองรายการชี้จุดเดียวกัน',
    new Set(withJack.problems.map((p) => p.index)).size === withJack.problems.length);
}

// ---------------------------------------------------------------------------
head('5. ทุกแปลงจริง — หาปัญหาได้เร็วพอใช้งานสด');
{
  let worst = 0;
  allFields().forEach(({ name, data }) => {
    const wp = data.generatedWaypoints || [];
    if (wp.length < 100) return;
    const up = uploadOf(wp, MP_DEFAULTS.obstacleClearance);
    const t0 = Date.now();
    const r = findPathProblems(wp, up, {});
    const ms = Date.now() - t0;
    worst = Math.max(worst, ms);
    console.log(`     ${name.slice(0, 22).padEnd(24)} ${String(wp.length).padStart(5)} จุด · เกิน ${String(r.problems.length).padStart(3)} จุด · ${ms} ms`);
    ok(`${name.slice(0, 18)} — ชี้จุดได้ไม่พัง`, Array.isArray(r.problems));
  });
  ok('ช้าสุดไม่เกิน 2 วินาที (หน่วง 0.35 วิ ก่อนคำนวณอยู่แล้ว)', worst < 2000, `${worst} ms`);
}

// ---------------------------------------------------------------------------
head('6. ปุ่มแก้จุดทีละจุด (ที่มาแทนท่ามือที่เดาไม่ถูก)');
{
  const f = (x, y) => [18.8 + y / 111320, 98.97 + x / (111320 * Math.cos((18.8 * Math.PI) / 180))];
  const P = [f(0, 0), f(10, 0), f(20, 0), f(30, 0)];

  // ---- ขยับแบบละเอียด ----
  const east = nudgePoint(P, 1, 1, 0);
  const north = nudgePoint(P, 1, 0, 1);
  const dE = (east[1][1] - P[1][1]) * 111320 * Math.cos((18.8 * Math.PI) / 180);
  const dN = (north[1][0] - P[1][0]) * 111320;
  ok('ปุ่มลูกศรตะวันออก ขยับได้ 1 ม. จริง', Math.abs(dE - 1) < 0.02, `${dE.toFixed(3)} ม.`);
  ok('ปุ่มลูกศรเหนือ ขยับได้ 1 ม. จริง', Math.abs(dN - 1) < 0.02, `${dN.toFixed(3)} ม.`);
  ok('ขยับแล้วจุดอื่นไม่ขยับตาม',
    east.length === P.length && east[0] === P[0] && east[2] === P[2]);
  ok('ขยับทีละ 0.1 ม. ได้ (ความละเอียดที่ลากเมาส์ทำไม่ได้)',
    Math.abs((nudgePoint(P, 1, 0.1, 0)[1][1] - P[1][1]) * 111320 * Math.cos((18.8 * Math.PI) / 180) - 0.1) < 0.005);

  // ---- แทรกจุด ----
  const mid = midpointOf(P, 1, 2);
  const ins = insertPointAt(P, 2, mid);
  ok('แทรกจุดแล้วได้จุดเพิ่มหนึ่งจุด', ins.length === P.length + 1);
  ok('จุดที่แทรกอยู่กึ่งกลางจริง',
    Math.abs(ins[2][0] - (P[1][0] + P[2][0]) / 2) < 1e-12
    && Math.abs(ins[2][1] - (P[1][1] + P[2][1]) / 2) < 1e-12);
  ok('แทรกแล้วลำดับจุดเดิมไม่สลับ',
    ins[0] === P[0] && ins[1] === P[1] && ins[3] === P[2] && ins[4] === P[3]);

  // ---- ลบจุด ----
  const del = removePointAt(P, 1);
  ok('ลบจุดแล้วเหลือน้อยลงหนึ่งจุด', del.length === P.length - 1);
  ok('ลบแล้วจุดที่เหลือเรียงเหมือนเดิม', del[0] === P[0] && del[1] === P[2] && del[2] === P[3]);
  ok('เหลือ 3 จุดแล้วลบไม่ได้ (ไม่ใช่เส้นทางแล้ว)',
    removePointAt([f(0, 0), f(1, 0), f(2, 0)], 1).length === 3);

  // ---- ย้ายจุด ----
  const mv = movePoint(P, 2, f(20, 5));
  ok('ย้ายจุดไปพิกัดใหม่ได้', Math.abs(mv[2][0] - f(20, 5)[0]) < 1e-12 && mv.length === P.length);

  // ---- ข้อมูลที่โชว์บนแผง ----
  const legs = legsAround(P, 1);
  ok('บอกความยาวขาสองข้างของจุดที่เลือก',
    Math.abs(legs.before - 10) < 0.2 && Math.abs(legs.after - 10) < 0.2,
    `${legs.before?.toFixed(2)} / ${legs.after?.toFixed(2)}`);
  ok('จุดแรกไม่มีขาก่อนหน้า', legsAround(P, 0).before === null);

  // ---- ค่าเพี้ยนต้องไม่พัง ----
  ok('ส่งค่าเพี้ยนแล้วคืนของเดิม',
    movePoint(null, 0, [1, 1]) === null
    && nudgePoint(P, 99, 1, 0) === P
    && removePointAt(P, -1) === P
    && midpointOf(P, 0, 99) === null);
}

// ---------------------------------------------------------------------------
head('7. ต่อสายเข้าหน้าเว็บครบ');
{
  const planner = code('pages/PlannerPage.jsx');
  ok('หน้าวางแผนเรียกใช้ตัวแก้ไข', /usePathEdit\(plan,/.test(planner));
  ok('วาดหมุดแก้ไขบนแผนที่', /<PathEditor/.test(planner));
  ok('มีแผงแก้ไขในแถบข้าง', /<PathEditSection/.test(planner));
  ok('กันไม่ให้ไปแก้ขาเชื่อมจุดจอด', /range=\{editRange\}/.test(planner) && /editRange/.test(planner));
  ok('ปิดหมุดเดิมตอนเปิดโหมดแก้ไข (กันหมุดซ้อน)', /draggable=\{!pathEdit\.enabled\}/.test(planner));
  ok('กดข้ามจุดแล้วแผนที่เลื่อนไปให้', /pathEdit\.flyTarget/.test(planner));
  ok('โหมดพ่วงตรวจมุมพับด้วย', /checkJackknife: !!trainGeo/.test(planner));

  const editor = code('components/map/PathEditor.jsx');
  ok('หมุดวาดเฉพาะที่อยู่ในจอ', /box\.contains\(/.test(editor) && /moveend/.test(editor));
  ok('มีเพดานจำนวนหมุด', /MAX_EDIT_HANDLES/.test(editor));
  ok('ลากแล้วส่งค่ากลับผ่าน ref (ไม่สะดุดตอน telemetry เด้ง)', /handlersRef\.current\.onMove/.test(editor));
  ok('คลิกขวาลบจุด', /contextmenu/.test(editor));

  const hook = code('hooks/usePathEdit.js');
  ok('มีประวัติย้อนกลับ', /undo/.test(hook) && /redo/.test(hook) && /MAX_HISTORY/.test(hook));
  ok('มีคำสั่งสำหรับปุ่มแก้จุด',
    /deletePicked/.test(hook) && /insertNear/.test(hook) && /nudgePicked/.test(hook) && /pickPoint/.test(hook));

  const panel = code('components/planner/PathEditSection.jsx');
  ok('แผงมีปุ่มลบจุดที่เลือก', /ลบจุดที่เลือก/.test(panel));
  ok('แผงมีปุ่มแทรกจุดทั้งสองข้าง', /แทรกก่อนจุดนี้/.test(panel) && /แทรกหลังจุดนี้/.test(panel));
  ok('แผงมีปุ่มขยับแบบละเอียด พร้อมเลือกระยะก้าว', /ขยับจุดแบบละเอียด/.test(panel) && /STEPS/.test(panel));
  ok('แผงมีปุ่มไล่ทีละจุด', /pickStep\(-1\)/.test(panel) && /pickStep\(1\)/.test(panel));
  ok('จุดที่เลือกเห็นชัดบนแผนที่', /pickedIndex/.test(code('components/map/PathEditor.jsx')));
  ok('หน่วงก่อนคำนวณ ไม่คำนวณทุกครั้งที่ลาก', /setTimeout/.test(hook));
  ok('เช็คก่อนว่าปุ่มไหนกดได้', /feasible/.test(hook));
}

console.log('');
console.log('==========================================================');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('==========================================================');
process.exit(fail > 0 ? 1 : 0);
