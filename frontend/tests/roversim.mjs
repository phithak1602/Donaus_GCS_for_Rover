// ทดสอบตัวจำลองที่วิ่งตาม "จุดที่ส่งขึ้นบอร์ดจริง" (roverSim.js)
// และการแก้ท่ออัปโหลดของหน้าโหมดพ่วงให้ไม่ทำลายโค้ง
//
// คำถามที่ผู้ใช้ถาม
// ----------------
// "ระบบลดจุดหยุดหมุนทำให้รถไม่หมุนอยู่กับที่ใช่ไหม  มีพ่วงแล้วหมุนอยู่กับที่รถเสียหาย"
//
// คำตอบที่วัดได้: ไม่ใช่ทุกแบบ  ชุดนี้คุมสามเรื่อง
//   1. ตัวจำลองทำตัวเหมือนบอร์ด (หยุดหมุนเฉพาะมุมเกิน WP_PIVOT_ANGLE, ถึงจุดที่ WP_RADIUS)
//   2. ตัวจำลองวิ่งจบทุกเส้นทางจริง ไม่ติดวน (เคยหมุนวน 147,271 รอบที่จุดห่างกัน 0.27 ม.)
//   3. ท่ออัปโหลดของหน้าโหมดพ่วงกันโค้งไว้ — หยุดหมุนจริงต้องน้อยลง ไม่ใช่มากขึ้น
import fs from 'node:fs';
import path from 'node:path';

import { followWaypoints, simParamsFromBoard, ROVER_SIM_DEFAULTS } from '../src/lib/roverSim.js';
import { ROUTE_PATTERNS, buildRoute } from '../src/lib/routePatterns.js';
import { simplifyPath, buildKeepOut } from '../src/lib/simplify.js';
import { makeLocalFrame } from '../src/lib/geo.js';
import { trainGeometry } from '../src/lib/trailer.js';
import { MP_DEFAULTS } from '../src/config.js';
import { allFields } from './fields.mjs';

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
const LIMIT = geo.jackknifeDeg;
const run = (xy, extra = {}) => followWaypoints(xy, { geo, ...extra });
const corner = (deg) => [[0, 0], [10, 0],
  [10 + 10 * Math.cos((deg * Math.PI) / 180), 10 * Math.sin((deg * Math.PI) / 180)]];
/** กลับหัวแถวด้วยส่วนโค้งรัศมี R ซอยทีละ step เมตร */
const uturnArc = (R, step) => {
  const pts = [[0, 0], [10, 0]];
  const n = Math.ceil((Math.PI * R) / step);
  for (let i = 1; i <= n; i += 1) {
    const a = -Math.PI / 2 + (Math.PI * i) / n;
    pts.push([10 + R * Math.cos(a), R + R * Math.sin(a)]);
  }
  pts.push([0, 2 * R]);
  return pts;
};

console.log('==========================================================');
console.log('ตัวจำลองวิ่งตามจุดแบบ ArduPilot + พ่วง');
console.log('==========================================================');

// ---------------------------------------------------------------------------
head('1. อ่านค่าจากบอร์ด');
{
  const d = simParamsFromBoard(null);
  ok('ไม่มีบอร์ด = ใช้ค่าในไฟล์ param ของรถคันนี้',
    d.wpRadius === 0.3 && d.pivotAngleDeg === 60 && d.pivotRateDeg === 60 && d.speed === 0.6);
  const b = simParamsFromBoard({
    WP_RADIUS: 0.5, WP_PIVOT_ANGLE: 0, WP_PIVOT_RATE: 90, WP_SPEED: 0, CRUISE_SPEED: 1.2,
    ATC_STR_RAT_MAX: 90, ATC_TURN_MAX_G: 0.3, TURN_RADIUS: 0.2, WP_ACCEL: 0, ATC_ACCEL_MAX: 2,
  });
  ok('WP_PIVOT_ANGLE = 0 ต้องคงเป็น 0 (ปิดการหมุน) ไม่กลายเป็น 60', b.pivotAngleDeg === 0);
  ok('WP_SPEED = 0 ใช้ CRUISE_SPEED แทน (พฤติกรรม ArduPilot)', b.speed === 1.2);
  ok('WP_ACCEL = 0 ใช้ ATC_ACCEL_MAX แทน', b.accel === 2);
  ok('ค่าอื่นอ่านตามบอร์ด', b.wpRadius === 0.5 && b.pivotRateDeg === 90
    && b.turnRateMaxDeg === 90 && b.turnMaxG === 0.3 && b.turnRadius === 0.2);
  ok('ค่าเพี้ยนไม่ทับค่าปริยาย', simParamsFromBoard({ WP_RADIUS: 'x', WP_SPEED: -1 }).wpRadius === 0.3
    && simParamsFromBoard({ WP_SPEED: -1 }).speed === ROVER_SIM_DEFAULTS.speed);
}

// ---------------------------------------------------------------------------
head('2. ทำตัวเหมือนบอร์ด — หยุดหมุนเฉพาะมุมเกิน WP_PIVOT_ANGLE');
{
  const s = run([[0, 0], [20, 0]]);
  ok('เส้นตรง: ไม่หมุน ถึงปลายทาง', s.ok && s.pivotCount === 0 && s.maxHitchDeg < 1);
  // 20 ม. ที่ 0.6 ม./วิ ≈ 33 วิ (เร่ง/เบรกด้วย 1 ม./วิ² เพิ่มไม่ถึงวินาที)
  ok('เวลาวิ่งสมจริง (20 ม. ≈ 33-36 วิ)', s.timeS > 32 && s.timeS < 37, `${s.timeS.toFixed(1)} วิ`);

  const c45 = run(corner(45));
  ok('มุม 45° วิ่งผ่านไม่หยุด', c45.ok && c45.pivotCount === 0, `${c45.pivotCount} ครั้ง`);
  const c59 = run(corner(59));
  ok('มุม 59° วิ่งผ่านไม่หยุด', c59.ok && c59.pivotCount === 0, `${c59.pivotCount} ครั้ง`);
  const c70 = run(corner(70));
  ok('มุม 70° หยุดหมุน 1 ครั้ง', c70.ok && c70.pivotCount === 1, `${c70.pivotCount} ครั้ง`);
  const c90 = run(corner(90));
  ok('มุม 90° หยุดหมุน 1 ครั้ง', c90.ok && c90.pivotCount === 1);
  /**
   * นี่คือสิ่งที่ผู้ใช้กลัว: หมุนอยู่กับที่ จุดต่อพ่วงถูกเหวี่ยง แต่พ่วงไม่ขยับตาม
   * มุมพับจึงโตเกินมุมที่หมุนด้วยซ้ำ
   */
  ok(`มุม 90° หมุนแล้วพ่วงพับเกินขีด ${LIMIT}° (ชนตัวรถ)`,
    c90.pivots[0].overLimit && c90.pivots[0].maxHitchDeg > 90,
    `${c90.pivots[0].maxHitchDeg.toFixed(0)}°`);
  // หมุน ~80° ที่ 60°/วิ ต้องใช้เวลาราวหนึ่งวินาทีกว่า ไม่ใช่พลิกทันที
  ok('เวลาหมุนสมจริงตาม WP_PIVOT_RATE', c90.pivots[0].durationS > 1 && c90.pivots[0].durationS < 2,
    `${c90.pivots[0].durationS.toFixed(2)} วิ`);

  const off = run(corner(90), { nav: { pivotAngleDeg: 0 } });
  ok('WP_PIVOT_ANGLE = 0: ไม่หมุนอยู่กับที่เลย แต่ยังไปถึง', off.ok && off.pivotCount === 0);
  const noTrailer = followWaypoints(corner(90));
  ok('ไม่มีพ่วงก็จำลองได้ (มุมพับเป็น 0)', noTrailer.ok && noTrailer.pivotCount === 1
    && noTrailer.maxHitchDeg === 0);
}

// ---------------------------------------------------------------------------
head('3. ส่วนโค้งที่ขบวนเลี้ยวได้ = ไม่หมุนอยู่กับที่ และพ่วงไม่พับ');
{
  [[3.13, 0.5], [3.13, 1.0]].forEach(([R, st]) => {
    const s = run(uturnArc(R, st));
    ok(`กลับหัวแถวโค้ง R${R} จุดห่าง ${st} ม.: ไม่หมุน`, s.ok && s.pivotCount === 0);
    ok(`กลับหัวแถวโค้ง R${R} จุดห่าง ${st} ม.: พ่วงพับไม่เกินขีด`, s.maxHitchDeg < LIMIT,
      `${s.maxHitchDeg.toFixed(0)}°`);
    ok(`กลับหัวแถวโค้ง R${R} จุดห่าง ${st} ม.: วิ่งตามเส้น (เบี่ยง < 0.15 ม.)`,
      s.maxCrossTrackM < 0.15, `${s.maxCrossTrackM.toFixed(2)} ม.`);
  });
  /**
   * ไม่หมุนอยู่กับที่ ไม่ได้แปลว่าพ่วงปลอดภัย
   * โค้งแคบกว่ารัศมีขบวน รถวิ่งผ่านได้แต่พ่วงพับเกินขีดเหมือนกัน
   */
  const tight = run(uturnArc(1.0, 0.5));
  ok('โค้งแคบ R1: ไม่หมุนก็จริง แต่ตัวจำลองต้องเห็นว่าพ่วงพับเกินขีด',
    tight.pivotCount === 0 && tight.maxHitchDeg > LIMIT, `${tight.maxHitchDeg.toFixed(0)}°`);
}

// ---------------------------------------------------------------------------
head('4. จุดที่ชิดกันกว่า WP_RADIUS ต้องไม่ทำให้ติดวน');
{
  /**
   * เจอจริงบน a.json: จุดห่างกัน 0.27 ม. รถยืนอยู่ในรัศมีของจุดถัดไปแล้ว
   * แต่ตัวจำลองเดิมตัดสินใจหมุนก่อนเช็คว่าถึงแล้ว เลยหมุนวน 147,271 รอบ
   * บอร์ดจริงเช็ค "ถึงแล้วหรือยัง" ก่อนทุกอย่างในทุกรอบ
   */
  const xy = [[-15.06, 1.97], [-0.21, 0.27], [0.24, -0.21], [0.23, 0.06], [-0.68, 1.12], [-1.37, 2.33], [-10, 15]];
  const s = run(xy);
  ok('ชุดจุดที่เคยติดวน วิ่งจบ', s.ok && !s.stuck, `หมุน ${s.pivotCount} ครั้ง`);
  ok('หมุนไม่กี่ครั้ง ไม่ใช่เป็นแสน', s.pivotCount <= 4, `${s.pivotCount} ครั้ง`);
  const dup = run([[0, 0], [5, 0], [5, 0], [5.1, 0], [10, 0]]);
  ok('จุดซ้ำ/จุดติดกันบนเส้นตรง ไม่หมุนเลย', dup.ok && dup.pivotCount === 0);
  ok('จุดน้อยกว่า 2 จุดไม่พัง', followWaypoints([[0, 0]]).ok === false
    && followWaypoints([]).states === 0);
}

// ---------------------------------------------------------------------------
head('5. แปลงจริง — ทุกแบบ วิ่งตามจุดที่ส่งขึ้นรถจริงจนจบ');

const PIV = 60;
const WPR = MP_DEFAULTS.fallbackWpRadius;
const clearance = Number((Math.max(geo.cfg.trailerW, geo.cfg.roverW) / 2 + 0.75).toFixed(2));
/** ตัวลดจุดของหน้าโหมดพ่วง — protect = ค่าที่ใช้ตอนนี้, ไม่ protect = ค่าเดิมก่อนแก้ */
const upload = (raw, keepOut, protect) => simplifyPath(raw, {
  tolerance: MP_DEFAULTS.simplifyTolerance, minLegLength: MP_DEFAULTS.minLegLength, keepOut,
  roundCorners: false, maxTurnDeg: protect ? PIV : 0, minWaypointGap: WPR,
  curveKeepDeg: protect ? 12 : 0,
}).points;

let before = 0;
let after = 0;
let worse = 0;
const table = [];
allFields().forEach(({ name, data }) => {
  const obstacles = data.obstacles || [];
  const ctx = {
    savedPolygon: data.savedPolygon, obstacles, spacing: 2, angle: 0, direction: 'horizontal',
    startH: 'top', startV: 'left', clearance, radius: Number(geo.recommendedRadius.toFixed(2)),
    wpRadius: WPR, pivotAngleDeg: PIV, pageRadius: 1.0, pageMinRadius: 0.5, geo,
  };
  const keepOut = buildKeepOut(obstacles, clearance);
  ROUTE_PATTERNS.filter((p) => p.id !== 'autoangle').forEach((p) => {
    const raw = buildRoute(p.id, ctx).waypoints || [];
    if (raw.length < 4) return;
    const F = makeLocalFrame(raw[0]);
    const a = followWaypoints(upload(raw, keepOut, false).map(F.toXY), { geo });
    const b = followWaypoints(upload(raw, keepOut, true).map(F.toXY), { geo });
    before += a.pivotCount;
    after += b.pivotCount;
    if (b.pivotCount > a.pivotCount + 1) worse += 1;
    table.push(`${name.slice(0, 14).padEnd(16)} ${p.id.padEnd(9)} หมุน ${String(a.pivotCount).padStart(3)}`
      + ` -> ${String(b.pivotCount).padStart(3)} · ชนตัวรถ ${String(b.pivotsOverLimit).padStart(3)}`
      + ` · พับสูงสุด ${b.maxHitchDeg.toFixed(0).padStart(3)}°`);
    ok(`${name.slice(0, 14)} ${p.id} — วิ่งจบทุกจุด`, b.ok && !b.stuck && b.reached >= b.total - 1,
      `ถึง ${b.reached}/${b.total - 1}`);
  });
});
table.forEach((l) => console.log(`     ${l}`));
console.log(`     รวมทุกแปลงทุกแบบ: หยุดหมุน ${before} -> ${after} ครั้ง`);
ok('กันโค้งตอนลดจุดแล้ว หยุดหมุนรวมลดลงชัดเจน (อย่างน้อย 10% · วัดได้ 612 -> 504)', after <= before * 0.9,
  `${before} -> ${after}`);
ok('ไม่มีแบบไหนแย่ลงเกิน 1 ครั้ง', worse === 0, `${worse} แบบ`);

// ---------------------------------------------------------------------------
head('6. แบบรถไถบนแปลงโล่ง = ไม่หมุนอยู่กับที่เลย (ตัวเทียบที่ต้องไม่ถอยหลัง)');
['a.json', 'แบบทดสอบการตีวง.json'].forEach((f) => {
  const fld = allFields().find((x) => x.name === f);
  if (!fld) return;
  const d = fld.data;
  const ctx = {
    savedPolygon: d.savedPolygon, obstacles: d.obstacles || [], spacing: 2, angle: 0,
    direction: 'horizontal', startH: 'top', startV: 'left', clearance, radius: 3.13,
    wpRadius: WPR, pivotAngleDeg: PIV, pageRadius: 1, pageMinRadius: 0.5, geo,
  };
  const raw = buildRoute('plow', ctx).waypoints;
  const F = makeLocalFrame(raw[0]);
  const s = followWaypoints(upload(raw, buildKeepOut(d.obstacles || [], clearance), true).map(F.toXY), { geo });
  ok(`${f} แบบรถไถ — หยุดหมุน 0 ครั้ง`, s.pivotCount === 0, `${s.pivotCount} ครั้ง`);
  ok(`${f} แบบรถไถ — พ่วงพับไม่เกินขีด`, s.maxHitchDeg < LIMIT, `${s.maxHitchDeg.toFixed(0)}°`);
});

// ---------------------------------------------------------------------------
head('7. ต่อสายครบ — หน้าเว็บใช้ของจริง ไม่ใช่ตัวเลขคนละชุด');
{
  const app = code('App.jsx');
  const trailerBlock = app.slice(app.indexOf('const trailerPlan = useMissionPlan'));
  ok('หน้าโหมดพ่วงสั่งตัวลดจุดให้กันโค้ง (maxWaypointTurnDeg)',
    /maxWaypointTurnDeg:/.test(trailerBlock.slice(0, 1500)));
  ok('หน้าโหมดพ่วงตั้ง curveKeepDeg', /curveKeepDeg: 12/.test(trailerBlock.slice(0, 1500)));

  const plan = code('hooks/useMissionPlan.js');
  ok('ค่าตั้งลดจุดตอนอัปโหลดเป็นชุดเดียว (uploadSimplifyOpts)',
    /simplifyPath\(rawWaypoints, uploadSimplifyOpts\)/.test(plan) && /uploadSimplifyOpts,/.test(plan));

  const routes = code('hooks/useRoutePatterns.js');
  ok('การ์ดลดจุดหยุดหมุนลดจุดด้วยชุดเดียวกับตอนอัปโหลด', /uploadOpts: plan\.uploadSimplifyOpts/.test(routes));
  ok('การ์ดนับหยุดหมุนจากตัวจำลองที่วิ่งตามจุด', /sharp: run\.pivotCount/.test(routes));

  const hook = code('hooks/useTrailerSimulation.js');
  ok('จำลองพ่วงด้วยตัววิ่งตามจุด ไม่ใช่ลากตามเส้น', /followWaypoints\(/.test(hook) && !/runTrain\(/.test(hook));
  ok('เล่นตามเวลาจริง (หมุนอยู่กับที่กินเวลา)', /indexAtTime\(/.test(hook));

  const page = code('pages/TrailerPlannerPage.jsx');
  ok('หน้าโหมดพ่วงส่งค่าบอร์ดให้ตัวจำลอง', /board\?\.params/.test(page));
  ok('วาดจุดหยุดหมุนบนแผนที่', /sim\.pivots/.test(page));
  ok('เตือนก่อนอัปโหลดเรื่องหยุดหมุน', /รถหยุดหมุนอยู่กับที่/.test(fs.readFileSync('src/pages/TrailerPlannerPage.jsx', 'utf8')));
}

console.log('');
console.log('==========================================================');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('==========================================================');
process.exit(fail > 0 ? 1 : 0);
