// ==========================================
// ตรวจก่อนออกสนามจริง — ตั้งแต่เส้นทางบนจอจนถึงจุดที่บอร์ดวิ่งจริง
// ==========================================
//
// ทำไมต้องมีชุดนี้แยก
// ------------------
// ชุดเดิมตรวจทีละชิ้น (ตัวสร้างเส้นทาง · ตัวลดจุด · โปรโตคอล) แต่ไม่มีชุดไหน
// ไล่ทั้งสายในครั้งเดียวว่า "จุดที่เห็นบนแผนที่" กับ "จุดที่บอร์ดวิ่งจริง"
// เป็นชุดเดียวกันไหม  ก่อนเอาไปทดสอบกับรถจริงต้องพิสูจน์ตรงนี้ให้ได้
//
// ไล่ตามลำดับจริงทุกขั้น
//   generatePath -> simplifyPath (uploadPlan) -> buildMissionItems
//   -> degE7 (MISSION_ITEM_INT) -> บอร์ดรวมจุดที่ชิดกว่า WP_RADIUS
//
// ขั้นสุดท้ายสำคัญที่สุดและไม่เคยมีใครตรวจ: ArduPilot ถือว่าถึงจุดแล้วทันที
// ที่เข้าใกล้กว่า WP_RADIUS จุดที่ชิดกันเกินไปจึงถูกข้ามรวดเดียว รถเลี้ยว
// ด้วย "มุมรวม" ที่ชันกว่าที่เราวางไว้ ส่วนโค้งที่ปัดไว้อาจไม่มีผลเลยก็ได้


import { generatePath } from '../src/lib/pathPlanner.js';
import {
  simplifyPath, buildKeepOut, countObstacleCrossings, auditPath, boardVisiblePath,
  checkVehicleClearance, pivotFreeSwing,
} from '../src/lib/simplify.js';
import { roverFootprint } from '../src/lib/trailer.js';
import { buildMissionItems, writeWaypointsFile, readWaypointsFile } from '../src/lib/missionFormat.js';
import { makeLocalFrame, distanceM, bearingDeg, angleDiff } from '../src/lib/geo.js';
import {
  MP_DEFAULTS, MAX_MISSION_ITEMS, MAV_CMD,
  MAV_FRAME_GLOBAL, MAV_FRAME_GLOBAL_RELATIVE_ALT,
} from '../src/config.js';
import { readField } from './fields.mjs';

let pass = 0;
let fail = 0;
function ok(name, cond, detail = '') {
  if (cond) {
    pass += 1;
    console.log(`  ผ่าน  ${name}`);
  } else {
    fail += 1;
    console.log(`  ล้มเหลว  ${name} ${detail}`);
  }
}
const head = (s) => console.log(`\n--- ${s} ---`);

// ---------------------------------------------------------------------------
// ตัวช่วยวัดผล
// ---------------------------------------------------------------------------

/** มุมหักที่จุด i (องศา) — 0 = ตรง, 180 = ย้อนกลับทางเดิม */
const turnAt = (P, i) =>
  Math.abs(angleDiff(bearingDeg(P[i - 1], P[i]), bearingDeg(P[i], P[i + 1])));

const sharpCount = (P, limit) => {
  let n = 0;
  for (let i = 1; i < P.length - 1; i += 1) if (turnAt(P, i) > limit) n += 1;
  return n;
};

const maxTurn = (P) => {
  let m = 0;
  for (let i = 1; i < P.length - 1; i += 1) m = Math.max(m, turnAt(P, i));
  return m;
};

/**
 * จำลองสิ่งที่บอร์ดทำจริงกับจุดที่ได้รับ
 *
 * ArduPilot ถือว่าถึงจุดแล้วเมื่อเข้าใกล้กว่า WP_RADIUS แล้วเปลี่ยนเป้าไปจุดถัดไป
 * ทันที ถ้าจุดถัดไปอยู่ในรัศมีเดียวกันอยู่แล้วก็ถือว่าถึงพร้อมกันและข้ามไปเลย
 * ผลคือรถไม่เคยวิ่งผ่านจุดที่ถูกข้าม แต่เลี้ยวด้วยมุมรวมของจุดที่เหลือแทน
 *
 * นี่คือเหตุผลที่วัดมุมจากเส้นทางบนจอแล้วผ่าน ไม่ได้แปลว่าหน้างานจะผ่าน
 */
function asBoardSees(points, wpRadius) {
  if (points.length < 3) return points.slice();
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i += 1) {
    if (distanceM(out[out.length - 1], points[i]) >= wpRadius) out.push(points[i]);
  }
  out.push(points[points.length - 1]);
  return out;
}

/** ปัดพิกัดเป็น degE7 แบบเดียวกับที่ MISSION_ITEM_INT ส่งลงสาย */
const quantizeE7 = (P) =>
  P.map((p) => [Math.round(p[0] * 1e7) / 1e7, Math.round(p[1] * 1e7) / 1e7]);

/**
 * ลอกลอจิก uploadPlan ของ useMissionPlan มาทั้งดุ้น
 *
 * ต้องตรงกันเป๊ะ ไม่งั้นชุดนี้จะตรวจของที่ไม่ได้ส่งขึ้นรถจริง
 */
function uploadPlanOf(rawWaypoints, { obstacles, clearanceM, cornerR, pivotAngleDeg, wpRadius }) {
  return simplifyPath(rawWaypoints, {
    tolerance: MP_DEFAULTS.simplifyTolerance,
    minLegLength: MP_DEFAULTS.minLegLength,
    keepOut: buildKeepOut(obstacles, clearanceM),
    roundCorners: false,
    maxTurnDeg: cornerR > 0 ? pivotAngleDeg : 0,
    minWaypointGap: wpRadius,
    curveKeepDeg: cornerR > 0 ? 12 : 0,
  });
}

// ---------------------------------------------------------------------------
// แปลงที่ใช้ทดสอบ — ของจริงหนึ่งแปลง ของสังเคราะห์สามแปลง
// ---------------------------------------------------------------------------
const rect = (lat, lng, w, h) => {
  const f = makeLocalFrame([lat, lng]);
  return [[0, 0], [w, 0], [w, h], [0, h]].map((xy) => f.toLatLng(xy));
};

const real = readField('a.json');

const FIELDS = [
  {
    name: 'แปลงจริง a.json (33 ก้อน)',
    polygon: real.savedPolygon, obstacles: real.obstacles, spacing: 2,
  },
  {
    name: 'สี่เหลี่ยม 110x70 ไม่มีก้อน',
    polygon: rect(18.79, 98.98, 110, 70), obstacles: [], spacing: 2,
  },
  {
    name: 'จัตุรัส 80x80 มีก้อนกลาง',
    polygon: rect(18.80, 98.99, 80, 80), spacing: 2,
    obstacles: [rect(18.8002, 98.9902, 10, 10)],
  },
  {
    name: 'แปลงแคบ 30x18 ระยะห่าง 1.5 ม.',
    polygon: rect(18.81, 99.0, 30, 18), obstacles: [], spacing: 1.5,
  },
];

const PIVOT = 60;   // WP_PIVOT_ANGLE ของรถคันนี้
const WPR = 0.3;    // WP_RADIUS ที่จูนไว้ใน v1_full.param

const genOpts = (f, cornerR, minR) => ({
  savedPolygon: f.polygon, savedLine: [], obstacles: f.obstacles,
  sweepSpacing: f.spacing, sweepAngle: 0, sweepDirection: 'horizontal',
  sweepStartH: 'top', sweepStartV: 'left',
  obstacleClearance: MP_DEFAULTS.obstacleClearance,
  cornerRadius: cornerR, cornerMinRadius: minR,
  pivotAngleDeg: PIVOT, wpRadius: WPR,
});

const planFor = (f, cornerR, minR, wpr = WPR) => {
  const raw = generatePath({ ...genOpts(f, cornerR, minR), wpRadius: wpr }).waypoints;
  return uploadPlanOf(raw, {
    obstacles: f.obstacles, clearanceM: MP_DEFAULTS.obstacleClearance,
    cornerR, pivotAngleDeg: PIVOT, wpRadius: wpr,
  });
};

console.log('==========================================================');
console.log('  ตรวจก่อนออกสนามจริง — เส้นทางบนจอ vs จุดที่บอร์ดวิ่งจริง');
console.log('==========================================================');

// ===========================================================================
head('1. โครงสร้างรายการภารกิจ ตรงกับ Mission Planner ทุกฟิลด์');
// ===========================================================================
{
  const f = FIELDS[0];
  const up = planFor(f, 1.0, 0.5);
  const home = { lat: 18.7883, lng: 98.9853, alt: 312.5 };
  const items = buildMissionItems(up.points, {
    home: [home.lat, home.lng], homeAlt: home.alt,
    defaultAlt: MP_DEFAULTS.defaultAlt, rtlAtEnd: false,
  });

  ok('จำนวนรายการ = จุดที่อัปโหลด + HOME', items.length === up.points.length + 1,
    `${items.length} vs ${up.points.length + 1}`);
  ok('seq เรียงต่อเนื่องจาก 0 ไม่ขาดไม่ซ้ำ', items.every((it, i) => it.seq === i));

  const h = items[0];
  ok('HOME: frame=0 (GLOBAL) · cmd=16 · current=1',
    h.frame === MAV_FRAME_GLOBAL && h.command === MAV_CMD.NAV_WAYPOINT && h.current === 1);
  ok('HOME ใช้พิกัด HOME จริงจากบอร์ด ไม่ใช่ก๊อปจุดแรกมาซ้ำ',
    h.lat === home.lat && h.lng === home.lng && h.alt === home.alt);
  ok('จุดอื่นทั้งหมด: frame=3 · cmd=16 · current=0 · autocontinue=1',
    items.slice(1).every((it) => it.frame === MAV_FRAME_GLOBAL_RELATIVE_ALT
      && it.command === MAV_CMD.NAV_WAYPOINT && it.current === 0 && it.autocontinue === 1));
  ok('p1..p4 เป็นศูนย์ทุกรายการ (NAV_WAYPOINT ของ Rover ไม่ใช้)',
    items.every((it) => it.p1 === 0 && it.p2 === 0 && it.p3 === 0 && it.p4 === 0));
  ok('ความสูงของ waypoint = defaultAlt ทุกจุด',
    items.slice(1).every((it) => it.alt === MP_DEFAULTS.defaultAlt));
  ok('ลำดับและพิกัดตรงกับเส้นทางบนจอทุกจุด ไม่สลับไม่ตกหล่น',
    items.slice(1).every((it, i) => it.lat === up.points[i][0] && it.lng === up.points[i][1]));

  const withRtl = buildMissionItems(up.points, { home: [home.lat, home.lng], rtlAtEnd: true });
  const last = withRtl[withRtl.length - 1];
  ok('เปิด RTL แล้วมี NAV_RETURN_TO_LAUNCH ต่อท้ายและ seq ถูกต้อง',
    last.command === MAV_CMD.NAV_RETURN_TO_LAUNCH && last.seq === withRtl.length - 1
    && withRtl.length === up.points.length + 2);
  ok(`จำนวนรายการไม่เกินหน่วยความจำบอร์ด (${MAX_MISSION_ITEMS})`,
    items.length <= MAX_MISSION_ITEMS, `${items.length} รายการ`);
}

// ===========================================================================
head('2. ความเที่ยงของพิกัดหลังแปลงเป็น degE7 ที่ส่งลงสาย');
// ===========================================================================
{
  let worstM = 0;
  let bad = 0;
  for (const f of FIELDS) {
    for (const p of planFor(f, 1.0, 0.5).points) {
      const e7 = [Math.round(p[0] * 1e7), Math.round(p[1] * 1e7)];
      if (!Number.isFinite(e7[0]) || !Number.isFinite(e7[1])) bad += 1;
      if (Math.abs(e7[0]) > 90e7 || Math.abs(e7[1]) > 180e7) bad += 1;
      if (e7[0] > 2147483647 || e7[0] < -2147483648) bad += 1;   // int32 ของ MISSION_ITEM_INT
      worstM = Math.max(worstM, distanceM(p, [e7[0] / 1e7, e7[1] / 1e7]));
    }
  }
  ok('ทุกพิกัดเป็นตัวเลขจริง อยู่ในขอบเขตโลก และไม่ล้น int32', bad === 0, `${bad} จุดมีปัญหา`);
  // 1e-7 องศา = 1.11 ซม. ครึ่งหนึ่งคือเพดานความคลาดเคลื่อนของรูปแบบเอง ไม่ใช่บั๊ก
  ok('คลาดเคลื่อนจากการปัดเป็น degE7 ไม่เกิน 1.2 ซม. (เพดานของรูปแบบเอง)',
    worstM <= 0.012, `${(worstM * 100).toFixed(2)} ซม.`);
}

// ===========================================================================
head('3. ไฟล์ .waypoints ที่ export ต้องอ่านกลับได้ตรงทุกจุด');
// ===========================================================================
{
  const f = FIELDS[2];
  const up = planFor(f, 1.0, 0.5);
  const items = buildMissionItems(up.points, { home: [18.8, 98.99], homeAlt: 300, defaultAlt: 1.0 });
  const back = readWaypointsFile(writeWaypointsFile(items));
  ok('อ่านกลับได้จำนวนรายการเท่าเดิม', back.length === items.length,
    `${back.length} vs ${items.length}`);
  const worst = Math.max(...items.map((it, i) =>
    distanceM([it.lat, it.lng], [back[i].lat, back[i].lng])));
  ok('พิกัดหลังเขียน-อ่านกลับคลาดไม่เกิน 1.2 ซม.', worst <= 0.012, `${(worst * 100).toFixed(2)} ซม.`);
  ok('frame / command / current ตรงเดิมทุกรายการ',
    items.every((it, i) => back[i].frame === it.frame && back[i].command === it.command
      && back[i].current === it.current));
}

// ===========================================================================
head('4. ปัดหัวมุมได้ผลจริงไหม — วัดที่จุดซึ่งบอร์ดวิ่งจริง');
// ===========================================================================
console.log('     (มุมเกิน 60° = บอร์ดหยุดหมุนอยู่กับที่ ซึ่งคืออาการที่เจอหน้างาน)\n');
console.log('     แปลง                                 ปิดปัดมุม   เปิดปัดมุม  กลับหัว>150°');
console.log('     --------------------------------------------------------------------');
{
  for (const f of FIELDS) {
    const measure = (cornerR, minR) => {
      const up = planFor(f, cornerR, minR);
      // สิ่งที่บอร์ดได้รับจริง: ปัดเป็น degE7 แล้วรวมจุดที่ชิดกว่า WP_RADIUS
      const board = asBoardSees(quantizeE7(up.points), WPR);
      return {
        n: up.points.length,
        sharp: sharpCount(board, PIVOT),
        hairpin: sharpCount(board, 150),
        max: maxTurn(board),
      };
    };
    const off = measure(0, 0);
    const on = measure(1.0, 0.5);
    console.log(`     ${f.name.padEnd(35)}${String(off.sharp).padStart(4)} มุม  ${String(on.sharp).padStart(6)} มุม`
      + `${String(on.hairpin).padStart(8)} จุด   (${off.n}->${on.n} จุด)`);

    /**
     * เกณฑ์ต่างกันตามชนิดของแปลง เพราะข้อจำกัดคนละเรื่อง
     *
     *   แปลงที่มุมทั้งหมดเป็นหัวแถว   ปัดได้หมด ต้องเหลือศูนย์
     *   แปลงที่มีก้อน                 มุมรอบก้อนมีขาสั้นเกินกว่าจะใส่โค้งได้
     *                                 จึงเรียกร้องได้แค่ "ต้องดีขึ้นชัดเจน"
     *
     * ที่เรียกร้องไม่ได้เลยคือมุมกลับหัวเกือบ 180° ซึ่งเกิดจากแถวถูกก้อนตัดขาด
     * แล้วเส้นทางต้องย้อนกลับทางเดิม ใส่โค้งรัศมีเท่าไรก็ไม่หาย ต้องแก้ที่
     * "รูปแบบการวางเส้นทาง" ไม่ใช่ที่การปัดมุม
     */
    if (f.obstacles.length === 0) {
      ok(`${f.name}: ไม่มีก้อน -> ต้องไม่เหลือจุดหยุดหมุนเลย`, on.sharp === 0,
        `เหลือ ${on.sharp} มุม · ชันสุด ${on.max.toFixed(0)}°`);
    } else {
      ok(`${f.name}: มีก้อน -> จุดหยุดหมุนต้องลดลงอย่างน้อย 40%`,
        on.sharp <= off.sharp * 0.6,
        `${off.sharp} -> ${on.sharp} มุม`);
      // มุมกลับหัวเป็นของเส้นทางเอง การปัดมุมต้องไม่ทำให้เพิ่มขึ้น
      const offHairpin = measure(0, 0).hairpin;
      ok(`${f.name}: ปัดมุมแล้วมุมกลับหัว (>150°) ต้องไม่เพิ่ม`,
        on.hairpin <= offHairpin, `${offHairpin} -> ${on.hairpin} จุด`);
    }
    ok(`${f.name}: ปัดมุมแล้วจุดหยุดหมุนไม่เพิ่มขึ้นเลย`, on.sharp <= off.sharp,
      `${off.sharp} -> ${on.sharp} มุม`);
  }
}

// ===========================================================================
head('5. ปัดมุมแล้วต้องไม่ทำให้เส้นทางเสียหาย');
// ===========================================================================
{
  for (const f of FIELDS) {
    const run = (cornerR, minR) => {
      const up = planFor(f, cornerR, minR);
      const F = makeLocalFrame(f.polygon[0]);
      const xy = up.points.map((p) => F.toXY(p));
      return {
        span: [Math.min(...xy.map((q) => q[0])), Math.max(...xy.map((q) => q[0])),
          Math.min(...xy.map((q) => q[1])), Math.max(...xy.map((q) => q[1]))],
        cross: countObstacleCrossings(up.points, buildKeepOut(f.obstacles, 0)).count,
      };
    };
    const off = run(0, 0);
    const on = run(1.0, 0.5);

    // ส่วนโค้งต้องกินเข้าด้านใน ไม่ล้ำออกนอกกรอบเดิม
    const grew = Math.max(off.span[0] - on.span[0], on.span[1] - off.span[1],
      off.span[2] - on.span[2], on.span[3] - off.span[3]);
    ok(`${f.name}: ปัดมุมแล้วไม่ล้ำออกนอกกรอบเดิม`, grew <= 0.05, `ล้ำออก ${grew.toFixed(2)} ม.`);
    ok(`${f.name}: ปัดมุมแล้วไม่ตัดผ่านสิ่งกีดขวางเพิ่ม`, on.cross <= off.cross,
      `${off.cross} -> ${on.cross} ช่วง`);
    // แถวยังยาวเท่าเดิม แค่หัวมุมมน พื้นที่ที่กวาดได้จึงหดได้ไม่เกินรัศมีที่ใช้ปัด
    const shrink = Math.max(on.span[0] - off.span[0], off.span[1] - on.span[1],
      on.span[2] - off.span[2], off.span[3] - on.span[3]);
    ok(`${f.name}: พื้นที่ที่กวาดได้ไม่หดเกินรัศมีที่ใช้ปัด`, shrink <= 1.05,
      `หดเข้า ${shrink.toFixed(2)} ม.`);
  }
}

// ===========================================================================
head('6. เส้นทางที่อัปโหลดต้องปลอดภัยและไม่มีคำเตือนค้าง');
// ===========================================================================
{
  for (const f of FIELDS) {
    const up = planFor(f, 1.0, 0.5);
    const w = auditPath(up.points, { wpRadius: WPR });
    const sharpW = w.filter((x) => x.includes('WP_PIVOT_ANGLE'));
    if (f.obstacles.length === 0) {
      ok(`${f.name}: ไม่มีคำเตือนเรื่องมุมหยุดหมุน`, sharpW.length === 0, sharpW.join(' | '));
    } else {
      // แปลงที่มีก้อนยังเหลือมุมได้ แต่ผู้ใช้ต้องเห็นคำเตือนก่อนกดอัปโหลดเสมอ
      ok(`${f.name}: มีมุมเหลือ -> ต้องมีคำเตือนขึ้นให้ผู้ใช้เห็นก่อนอัปโหลด`,
        sharpCount(up.points, PIVOT) === 0 ? sharpW.length === 0 : sharpW.length > 0);
    }
    ok(`${f.name}: เส้นทางที่อัปโหลดไม่ตัดผ่านสิ่งกีดขวางเลย`,
      countObstacleCrossings(up.points, buildKeepOut(f.obstacles, 0)).count === 0);

    /**
     * ข้อที่สำคัญที่สุดของทั้งชุด
     *
     * บอร์ดข้ามจุดที่ชิดกันกว่า WP_RADIUS ถ้าจุดที่ถูกข้ามคือจุดที่วางไว้
     * เพื่ออ้อมก้อน รถจะตัดตรงเข้าหาก้อนทันที  ต้องพิสูจน์ว่าเส้นทางที่
     * "บอร์ดวิ่งจริง" ยังปลอดภัย ไม่ใช่แค่เส้นทางที่เราวางไว้
     */
    // ที่ WP_RADIUS ของรถคันนี้ (0.3 ม.) ต้องปลอดภัยเสมอ
    ok(`${f.name}: WP_RADIUS จริงของรถ (${WPR} ม.) -> บอร์ดข้ามจุดแล้วยังไม่ชนก้อน`,
      countObstacleCrossings(asBoardSees(quantizeE7(up.points), WPR),
        buildKeepOut(f.obstacles, 0)).count === 0);

    /**
     * WP_RADIUS กว้างกว่านั้นอาจกินจุดอ้อมก้อนทิ้งจนรถวิ่งทะลุก้อน
     *
     * แก้จากฝั่งเราไม่ได้ เพราะเป็นค่าที่ตั้งอยู่ในบอร์ด สิ่งที่ต้องรับประกันได้
     * คือ "ตรวจเจอและเตือน" ไม่ใช่ปล่อยให้ไปรู้ตอนรถชนไปแล้ว
     * (จัตุรัส 80x80 ที่มีก้อนกลาง: WP_RADIUS 1 ม. ขึ้นไปจะวิ่งทะลุก้อน)
     */
    for (const wpr of [0.5, 1.0, 2.0]) {
      const board = asBoardSees(quantizeE7(up.points), wpr);
      const cross = countObstacleCrossings(board, buildKeepOut(f.obstacles, 0)).count;
      const detected = countObstacleCrossings(
        boardVisiblePath(up.points, wpr), buildKeepOut(f.obstacles, 0)
      ).count;
      ok(`${f.name}: WP_RADIUS ${wpr} ม. -> ${cross === 0 ? 'ไม่ชนก้อน' : `ชนก้อน ${cross} ช่วง แต่ระบบตรวจเจอและเตือนได้`}`,
        cross === 0 || detected > 0, `ระบบตรวจได้ ${detected} ช่วง`);
    }
  }
}

// ===========================================================================
head('7. WP_RADIUS ของบอร์ดกว้างขึ้น = การปัดมุมถูกกินทิ้ง');
// ===========================================================================
console.log('     บอร์ดถือว่าถึงจุดแล้วเมื่อเข้าใกล้กว่า WP_RADIUS จุดบนส่วนโค้ง');
console.log('     ที่ห่างกันน้อยกว่านั้นจึงถูกข้ามรวดเดียว เหลือแต่หัวมุมเดิม\n');
console.log('     รัศมีปัดมุม \\ WP_RADIUS    0.30   0.50   0.75   1.00');
{
  const f = FIELDS[1];   // แปลงสะอาด จะได้เห็นผลของ WP_RADIUS ล้วน ๆ
  const grid = {};
  for (const cr of [0.8, 1.0, 1.5]) {
    let row = `     ${cr.toFixed(2).padStart(9)} ม.            `;
    for (const wpr of [0.3, 0.5, 0.75, 1.0]) {
      const up = planFor(f, cr, cr / 2, wpr);
      const s2 = sharpCount(asBoardSees(quantizeE7(up.points), wpr), PIVOT);
      grid[`${cr}|${wpr}`] = s2;
      row += String(s2).padStart(6) + ' ';
    }
    console.log(row);
  }
  console.log('\n     (ตัวเลข = จุดที่บอร์ดจะหยุดหมุน · 0 = ปัดมุมได้ผลเต็มที่)');

  // เส้นแบ่งที่วัดได้: รัศมีปัดมุมต้องเกินสองเท่าของ WP_RADIUS
  ok('รัศมีปัดมุมเกินสองเท่าของ WP_RADIUS -> ปัดมุมได้ผลเต็มที่',
    grid['0.8|0.3'] === 0 && grid['1|0.3'] === 0 && grid['1|0.5'] === 0
    && grid['1.5|0.5'] === 0);
  ok('รัศมีปัดมุมไม่ถึงสองเท่าของ WP_RADIUS -> การปัดมุมถูกกินทิ้ง (ต้องเตือน)',
    grid['0.8|0.5'] > 0 && grid['1|0.75'] > 0 && grid['1.5|1'] > 0);

  /**
   * ระบบต้องเตือนเองเมื่อเจอกรณีนี้ ไม่ใช่ปล่อยให้ผู้ใช้ไปเจอหน้างาน
   *
   * เดิม UI ขึ้นเขียวว่า "ปัดให้แล้ว 68 มุม" ทั้งที่เส้นทางที่ส่งขึ้นรถ
   * ยังหยุดหมุน 68 จุดเท่าเดิม เพราะตัวเลขนั้นนับก่อนผ่านตัวลดจุด
   */
  const bad = planFor(f, 0.8, 0.4, 0.5);
  const warn = auditPath(bad.points, { wpRadius: 0.5 });
  ok('กรณีถูกกินทิ้ง: มีคำเตือนเรื่องมุมหยุดหมุนขึ้นให้ผู้ใช้เห็น',
    warn.some((x) => x.includes('WP_PIVOT_ANGLE')));
}

// ===========================================================================
head('8. ตัวรถชนสิ่งกีดขวางไหม — ทั้งตอนวิ่งตรงและตอนหยุดหมุน');
// ===========================================================================
{
  const foot = roverFootprint();
  console.log(`     ตัวรถกว้าง 1.00 x ยาว 1.20 ม. บอร์ด RTK ห่างหน้ารถ 0.70 ม.`);
  console.log(`     วิ่งตรง    ต้องเผื่อ >= ${foot.halfWidth.toFixed(2)} ม.  (ครึ่งความกว้าง)`);
  console.log(`     หมุนกับที่ ต้องเผื่อ >= ${foot.pivotRadius.toFixed(2)} ม.  (มุมรถที่ไกลสุดจากบอร์ด)
`);
  ok('ครึ่งความกว้างตัวรถ = 0.50 ม.', Math.abs(foot.halfWidth - 0.5) < 1e-9);
  ok('รัศมีที่ตัวรถกวาดตอนหมุนกับที่ = 0.86 ม.', Math.abs(foot.pivotRadius - 0.860232) < 1e-4,
    foot.pivotRadius.toFixed(4));

  const f = FIELDS[0];   // แปลงจริงที่มีก้อน 33 ก้อน
  console.log('     ระยะเผื่อ   จุด   ตัวรถทับก้อน   หยุดหมุน   หมุนแล้วกวาดโดน');
  console.log('     -------------------------------------------------------------');
  const res = {};
  for (const cl of [0.3, 0.5, 1.0]) {
    const raw = generatePath({ ...genOpts(f, 1.0, 0.5), obstacleClearance: cl }).waypoints;
    const up = uploadPlanOf(raw, {
      obstacles: f.obstacles, clearanceM: cl, cornerR: 1.0, pivotAngleDeg: PIVOT, wpRadius: WPR,
    });
    const v = checkVehicleClearance(up.points, f.obstacles, {
      halfWidth: foot.halfWidth, pivotRadius: foot.pivotRadius, pivotAngleDeg: PIVOT,
    });
    res[cl] = v;
    console.log(`     ${cl.toFixed(2)} ม.  ${String(up.points.length).padStart(5)}`
      + `${String(v.bodyHits).padStart(13)}${String(v.pivotStops).padStart(11)}`
      + `${String(v.pivotHits).padStart(17)}`);
  }

  /**
   * ค่าเริ่มต้น 0.30 ม. ไม่ปลอดภัยกับรถคันนี้ และไม่มีอะไรบอกมาก่อนเลย
   *
   * ระบบแก้ให้เองไม่ได้ เพราะการเพิ่มระยะเผื่อ = เปลี่ยนเส้นทางทั้งเส้น
   * ซึ่งเป็นการตัดสินใจของผู้ใช้  สิ่งที่ต้องรับประกันคือ "ตรวจเจอและเตือน"
   */
  ok('ระยะเผื่อ 0.30 ม. -> ตรวจเจอว่าตัวรถทับก้อน (ต้องเตือน)', res[0.3].bodyHits > 0,
    `${res[0.3].bodyHits} จุด`);
  ok('ระยะเผื่อ 0.30 ม. -> ตรวจเจอว่าหมุนแล้วกวาดโดนก้อน (ต้องเตือน)', res[0.3].pivotHits > 0,
    `${res[0.3].pivotHits} จุด`);
  ok('ระยะเผื่อ 1.00 ม. -> ตัวรถไม่ทับก้อนเลย', res[1.0].bodyHits === 0, `${res[1.0].bodyHits} จุด`);
  ok('ระยะเผื่อ 1.00 ม. -> หมุนแล้วไม่กวาดโดนก้อนเลย', res[1.0].pivotHits === 0,
    `${res[1.0].pivotHits} จุด`);

  // แปลงที่ไม่มีก้อนต้องไม่มีเรื่องให้เตือน
  const clean = uploadPlanOf(generatePath(genOpts(FIELDS[1], 1.0, 0.5)).waypoints, {
    obstacles: [], clearanceM: 0.3, cornerR: 1.0, pivotAngleDeg: PIVOT, wpRadius: WPR,
  });
  const cv = checkVehicleClearance(clean.points, [], {
    halfWidth: foot.halfWidth, pivotRadius: foot.pivotRadius, pivotAngleDeg: PIVOT,
  });
  ok('แปลงไม่มีก้อน -> ไม่มีคำเตือนเรื่องตัวรถชน', cv.bodyHits === 0 && cv.pivotHits === 0);
}

// ===========================================================================
head('9. ปิดการหมุนที่บอร์ด (WP_PIVOT_ANGLE = 0) เป็นทางลัดที่ปลอดภัยไหม');
// ===========================================================================
{
  /**
   * ปิดการหมุนแล้วรถจะเลี้ยวผ่านหัวมุมด้วยรัศมีวงเลี้ยวของตัวเอง
   * ซึ่งแปลว่ามันลัดมุมออกนอกเส้นทาง  ระยะที่ลัดระเบิดเมื่อมุมเข้าใกล้ 180°
   */
  console.log('     มุมหัก   ระยะที่รถกวาดออกนอกเส้นทาง (รัศมีวงเลี้ยว 1 ม.)');
  const swingAt = (deg) => 1 / Math.tan((((180 - deg) * Math.PI) / 180) / 2);
  for (const d of [60, 90, 120, 150, 166, 175]) {
    console.log(`     ${String(d).padStart(4)}°       ${swingAt(d).toFixed(1)} ม.`);
  }
  console.log('');
  ok('มุม 90° -> กวาดออก 1 เท่าของรัศมี', Math.abs(swingAt(90) - 1) < 0.01);
  ok('มุม 166° -> กวาดออก 8 เท่าของรัศมี (ปิดการหมุนไม่ปลอดภัย)',
    swingAt(166) > 8 && swingAt(166) < 8.5, swingAt(166).toFixed(1));

  // แปลงสะอาด: ปัดมุมแล้วไม่มีมุมชันเหลือ ปิดการหมุนได้จริง
  const clean = planFor(FIELDS[1], 1.0, 0.5);
  const cs = pivotFreeSwing(clean.points, 1.0);
  console.log(`     แปลงไม่มีก้อน  : ชันสุด ${cs.maxTurnDeg.toFixed(0)}° -> กวาดออกสูงสุด ${cs.maxSwingM.toFixed(2)} ม.`);
  ok('แปลงไม่มีก้อน -> ปิดการหมุนได้ กวาดออกไม่เกิน 2 ม.', cs.maxSwingM <= 2,
    `${cs.maxSwingM.toFixed(2)} ม.`);

  // แปลงจริงที่มีก้อน: ยังมีมุมกลับหัว ปิดการหมุนแล้วอันตรายกว่าเดิม
  const rough = planFor(FIELDS[0], 1.0, 0.5);
  const rs = pivotFreeSwing(rough.points, 1.0);
  console.log(`     แปลงจริง a.json: ชันสุด ${rs.maxTurnDeg.toFixed(0)}° -> กวาดออกสูงสุด ${rs.maxSwingM.toFixed(1)} ม.`
    + ` · มุมที่กวาดเกิน 2 ม. มี ${rs.over2m} จุด`);
  ok('แปลงที่มีมุมกลับหัว -> ตรวจเจอว่าปิดการหมุนแล้วจะกวาดออกไกล (ต้องเตือน)',
    rs.maxSwingM > 2 && rs.over2m > 0, `${rs.maxSwingM.toFixed(1)} ม.`);
  ok('เส้นทางตรง ๆ ไม่มีมุม -> ไม่รายงานการกวาดออก',
    pivotFreeSwing([[18.79, 98.98], [18.791, 98.98], [18.792, 98.98]], 1.0).maxSwingM === 0);
}

// ===========================================================================
head('10. กรณีผิดปกติที่ต้องไม่ส่งของเสียขึ้นรถ');
// ===========================================================================
{
  // ไม่มี HOME จากบอร์ด -> ต้องถอยไปใช้จุดแรกของเส้นทาง ไม่ใช่ (0,0) กลางมหาสมุทร
  const pts = [[18.79, 98.98], [18.7901, 98.9801]];
  const noHome = buildMissionItems(pts, { home: null });
  ok('ไม่มี HOME จากบอร์ด -> ใช้จุดแรกของเส้นทางเป็น HOME ไม่ใช่ (0,0)',
    noHome[0].lat === pts[0][0] && noHome[0].lng === pts[0][1]);

  const empty = buildMissionItems([], { home: null });
  ok('เส้นทางว่าง -> ได้แค่ HOME ไม่มี waypoint หลอก',
    empty.length === 1 && empty[0].lat === 0 && empty[0].lng === 0);

  const one = buildMissionItems([[18.79, 98.98]], { home: [18.7, 98.9] });
  ok('เส้นทางจุดเดียว -> HOME + 1 จุด seq ถูกต้อง',
    one.length === 2 && one[0].seq === 0 && one[1].seq === 1);

  const huge = Array.from({ length: MAX_MISSION_ITEMS + 50 }, (_, i) => [18.79 + i * 1e-5, 98.98]);
  ok('เส้นทางเกินหน่วยความจำบอร์ด -> ตรวจพบได้ก่อนส่ง',
    buildMissionItems(huge, { home: null }).length > MAX_MISSION_ITEMS);
}

// ===========================================================================
head('11. ปุ่มคำนวณของหน้าวางแผนปกติ ต้องไม่หยุดหมุนตรงสิ่งกีดขวาง');
// ===========================================================================
console.log('     กดปุ่มเดียวต้องได้ครบ ไม่ต้องไปเลือกรูปแบบเพิ่ม');
console.log('     แปลง                          จุด  หยุดหมุน  ชันสุด');
console.log('     -------------------------------------------------');
{
  /**
   * ทางอ้อมก้อนแบบ "ส่วนโค้งสัมผัส" ต้องทำงานในโหมดกวาดธรรมดาด้วย
   *
   * เดิมเปิดเฉพาะโหมดหัวแปลง (ที่ตั้งรัศมีวงเลี้ยว) โหมดกวาดธรรมดาจึงตัดแถว
   * เป็นท่อนที่ขอบก้อนแล้วเลาะขอบเป็นเส้นหัก ซึ่งมีขายาว 0.3-1.5 ม.
   * ปัดมุมไม่ได้เลย รถเลยหยุดหมุนทุกครั้งที่เจอก้อน
   *
   * ก่อนแก้ / หลังแก้ (จุดที่รถหยุดหมุน)
   *      80x80 ก้อนใหญ่กลาง    6 -> 0
   *      100x70 สามก้อนใหญ่   14 -> 0
   *      110x70 ก้อนยาวขวาง    3 -> 0
   */
  const CL = 1.0;
  const obsFields = [
    { name: '80x80 ก้อนใหญ่กลาง', poly: rect(18.80, 98.99, 80, 80), obs: [rect(18.8002, 98.9902, 20, 20)] },
    { name: '110x70 ก้อนยาวขวาง', poly: rect(18.79, 98.98, 110, 70), obs: [rect(18.7903, 98.9803, 50, 8)] },
  ];
  obsFields.forEach((f) => {
    const raw = generatePath({
      savedPolygon: f.poly, savedLine: [], obstacles: f.obs,
      sweepSpacing: 2, sweepAngle: 0, sweepDirection: 'horizontal',
      sweepStartH: 'top', sweepStartV: 'left', obstacleClearance: CL,
      cornerRadius: 1.0, cornerMinRadius: 0.5, pivotAngleDeg: PIVOT, wpRadius: WPR,
    });
    const up = uploadPlanOf(raw.waypoints, {
      obstacles: f.obs, clearanceM: CL, cornerR: 1.0, pivotAngleDeg: PIVOT, wpRadius: WPR,
    });
    const board = asBoardSees(quantizeE7(up.points), WPR);
    const sharp = sharpCount(board, PIVOT);
    console.log(`     ${f.name.padEnd(28)}${String(up.points.length).padStart(5)}${String(sharp).padStart(9)}`
      + `${maxTurn(board).toFixed(0).padStart(8)}°`);
    ok(`${f.name}: ปุ่มคำนวณเดียว -> ไม่มีจุดหยุดหมุนเลย`, sharp === 0, `เหลือ ${sharp} มุม`);
    ok(`${f.name}: ไม่ตัดผ่านสิ่งกีดขวาง`,
      countObstacleCrossings(up.points, buildKeepOut(f.obs, 0)).count === 0);
    ok(`${f.name}: ทางอ้อมส่วนโค้งถูกใช้จริง`, raw.detour && raw.detour.arcDetoursMade > 0,
      JSON.stringify(raw.detour));
  });

  // ปิดการปัดหัวมุม = ไม่มีรัศมีให้วางทางอ้อม ต้องถอยไปใช้ทางเดิมโดยไม่พัง
  const off = generatePath({
    savedPolygon: obsFields[0].poly, savedLine: [], obstacles: obsFields[0].obs,
    sweepSpacing: 2, sweepAngle: 0, sweepDirection: 'horizontal',
    sweepStartH: 'top', sweepStartV: 'left', obstacleClearance: CL,
    cornerRadius: 0, cornerMinRadius: 0, pivotAngleDeg: PIVOT, wpRadius: WPR,
  });
  ok('ปิดปัดหัวมุม -> ไม่วางทางอ้อมส่วนโค้ง แต่ยังสร้างเส้นทางได้และไม่ชนก้อน',
    off.waypoints.length > 10 && off.detour.arcDetoursMade === 0
    && countObstacleCrossings(off.waypoints, buildKeepOut(obsFields[0].obs, 0)).count === 0);
}

console.log('\n==========================================================');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('==========================================================');
process.exit(fail ? 1 : 0);
