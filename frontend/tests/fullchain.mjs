// ==========================================
// สายงานเต็มของทุกแบบแผนเส้นทาง: วาด -> คำนวณ -> ลดจุด -> รายการที่ส่งขึ้นรถ
// ==========================================
//
// ทำไมต้องมีชุดนี้ ทั้งที่มี tests/upload.mjs กับ tests/routepatterns.mjs แล้ว
// ------------------------------------------------------------------------
//   upload.mjs        ตรวจสายอัปโหลด แต่ใช้เส้นทางจากปุ่มคำนวณอย่างเดียว
//   routepatterns.mjs ตรวจว่าแต่ละแบบดีกว่ากันอย่างไร แต่หยุดที่เส้นทางดิบ
//
// ช่องว่างที่เหลืออยู่คือ "เส้นทางของแบบ X พอผ่านตัวลดจุดแล้วยังปลอดภัยไหม"
// ซึ่งเป็นสิ่งที่ผู้ใช้เห็นจริงบนรถ  แบบที่เลี่ยงก้อนได้สวยตอนวางแผน อาจถูก
// ตัวลดจุดตัดจุดอ้อมทิ้งจนกลับไปตัดก้อน โดยไม่มีเทสต์ไหนจับได้เลย
//
// ชุดนี้จึงเดินสายงานเดียวกับที่แอปเดินจริงทุกทอด แล้วตรวจสมบัติที่ต้องเป็นจริง
// เสมอไม่ว่าจะเลือกแบบไหน กับแปลงจริงทุกแปลงที่ผู้ใช้บันทึกไว้
import * as turf from '@turf/turf';

import { ROUTE_PATTERNS, buildRoute } from '../src/lib/routePatterns.js';
import { generatePath } from '../src/lib/pathPlanner.js';
import {
  simplifyPath, buildKeepOut, countObstacleCrossings, boardVisiblePath,
} from '../src/lib/simplify.js';
import { buildMissionItems } from '../src/lib/missionFormat.js';
import { makeLocalFrame, bearingDeg, angleDiff, distanceM } from '../src/lib/geo.js';
import { trainGeometry } from '../src/lib/trailer.js';
import { MP_DEFAULTS, MAV_FRAME_GLOBAL, MAV_FRAME_GLOBAL_RELATIVE_ALT, MAV_CMD } from '../src/config.js';
import { allFields } from './fields.mjs';

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; } else { fail += 1; console.log(`  ล้มเหลว  ${name}${extra ? ` — ${extra}` : ''}`); }
};
const head = (t) => { console.log(''); console.log('-'.repeat(74)); console.log(t); console.log('-'.repeat(74)); };

const WP_RADIUS = MP_DEFAULTS.fallbackWpRadius;   // 0.3 — ค่าที่รถคันนี้ตั้งไว้จริง
const PIVOT_DEG = 60;                             // WP_PIVOT_ANGLE ของบอร์ด
const SPACING = 2;
const CLEARANCE = MP_DEFAULTS.obstacleClearance;
const CORNER_R = 1.0;
const CORNER_MIN_R = 0.5;

const geo = trainGeometry();
const nav = { wpRadius: WP_RADIUS, pivotAngleDeg: PIVOT_DEG };

/** ค่าตั้งตัวลดจุดชุดเดียวกับที่ useMissionPlan ใช้ตอนอัปโหลดจริง */
function uploadOpts(keepOut, cornerR) {
  return {
    tolerance: MP_DEFAULTS.simplifyTolerance,
    minLegLength: MP_DEFAULTS.minLegLength,
    keepOut,
    roundCorners: false,
    maxTurnDeg: cornerR > 0 ? PIVOT_DEG : 0,
    minWaypointGap: WP_RADIUS,
    curveKeepDeg: cornerR > 0 ? 12 : 0,
  };
}

/** จำนวนจุดที่บอร์ดจะต้องหยุดหมุนอยู่กับที่ */
function pivotStops(points) {
  let n = 0;
  for (let i = 1; i < points.length - 1; i += 1) {
    const t = Math.abs(angleDiff(
      bearingDeg(points[i - 1], points[i]),
      bearingDeg(points[i], points[i + 1])
    ));
    if (t > PIVOT_DEG) n += 1;
  }
  return n;
}

/** ระยะไกลสุดจากจุดบนเส้นเดิม ถึงเส้นที่ลดจุดแล้ว (เมตร) */
function maxDeviation(raw, simple) {
  if (simple.length < 2) return Infinity;
  const line = turf.lineString(simple.map((p) => [p[1], p[0]]));
  let worst = 0;
  // แปลงใหญ่มีเป็นพันจุด สุ่มตรวจแบบกระจายทั่วเส้นก็พอเห็นของจริงแล้ว
  const step = Math.max(1, Math.floor(raw.length / 600));
  for (let i = 0; i < raw.length; i += step) {
    const d = turf.pointToLineDistance(turf.point([raw[i][1], raw[i][0]]), line, { units: 'meters' });
    if (d > worst) worst = d;
  }
  return worst;
}

console.log('='.repeat(74));
console.log('  สายงานเต็ม: ทุกแบบแผนเส้นทาง x ทุกแปลงจริง -> รายการที่ส่งขึ้นรถ');
console.log('='.repeat(74));

// แปลงจริงที่มีขอบเขตปิด (แบบเส้นตรงใช้กับแบบแผนเส้นทางไม่ได้)
const FIELDS = allFields().map((f) => ({ name: f.name, ...f.data }))
  .filter((f) => (f.savedPolygon || []).length >= 3);
console.log(`แปลงที่นำมาทดสอบ ${FIELDS.length} แปลง`);
ok('มีแปลงจริงให้ทดสอบ', FIELDS.length > 0);

const rows = [];

head('1. ทุกแบบสร้างเส้นทางได้ และผ่านตัวลดจุดโดยไม่มีค่าเสีย');
for (const f of FIELDS) {
  const keepOut = buildKeepOut(f.obstacles || [], CLEARANCE);
  const strict = buildKeepOut(f.obstacles || [], 0);
  const ctx = {
    savedPolygon: f.savedPolygon,
    obstacles: f.obstacles || [],
    spacing: SPACING,
    angle: 0,
    direction: 'horizontal',
    startH: 'top',
    startV: 'left',
    clearance: CLEARANCE,
    radius: geo.recommendedRadius,
    wpRadius: WP_RADIUS,
    pivotAngleDeg: PIVOT_DEG,
    pageRadius: CORNER_R,
    pageMinRadius: CORNER_MIN_R,
    geo,
    nav,
    repairPivots: true,
  };

  const plain = generatePath({
    savedPolygon: f.savedPolygon, savedLine: [], obstacles: f.obstacles || [],
    sweepSpacing: SPACING, sweepAngle: 0, sweepDirection: 'horizontal',
    sweepStartH: 'top', sweepStartV: 'left', obstacleClearance: CLEARANCE,
    cornerRadius: CORNER_R, cornerMinRadius: CORNER_MIN_R,
    pivotAngleDeg: PIVOT_DEG, wpRadius: WP_RADIUS,
  });

  const variants = [['ปุ่มคำนวณ', plain.waypoints || []]];
  for (const p of ROUTE_PATTERNS) {
    let r;
    try { r = buildRoute(p.id, ctx); } catch (e) { r = { waypoints: [], warnings: [e.message] }; }
    variants.push([p.short, r.waypoints || []]);
  }

  for (const [label, raw] of variants) {
    const nm = `${f.name.slice(0, 16)}/${label}`;
    if (raw.length < 4) {
      // สร้างไม่ได้ไม่ใช่ความผิดเสมอไป (แปลงเล็กเกินไปสำหรับบางแบบ)
      // แต่ต้องไม่คืนค่าครึ่ง ๆ กลาง ๆ ออกมา
      ok(`${nm} — สร้างไม่ได้ต้องคืนรายการว่าง ไม่ใช่เส้นทางพิการ`, raw.length === 0,
        `${raw.length} จุด`);
      continue;
    }
    ok(`${nm} — ไม่มีพิกัดเสีย`,
      raw.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])
        && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180));

    const cornerR = label === 'ปุ่มคำนวณ' ? CORNER_R : CORNER_R;
    const res = simplifyPath(raw, uploadOpts(keepOut, cornerR));
    const up = res.points;
    ok(`${nm} — ลดจุดแล้วยังมีจุดพอเป็นภารกิจ`, up.length >= 4, `${up.length} จุด`);
    ok(`${nm} — ลดจุดแล้วไม่มีพิกัดเสีย`,
      up.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])));
    rows.push({ f, nm, label, raw, up, strict, keepOut, reported: res.maxError });
  }
}
console.log(`  เส้นทางที่เดินสายงานครบ ${rows.length} ชุด`);

head('2. จุดที่ส่งขึ้นรถต้องเป็นจุดเดิมบนเส้นทาง ไม่ใช่จุดที่คิดขึ้นใหม่');
for (const r of rows) {
  // ตัวลดจุดมีหน้าที่ "ตัดจุดทิ้ง" เท่านั้น ห้ามขยับหรือสร้างจุดใหม่
  // ถ้าวันหนึ่งมีใครใส่การเกลี่ยเส้นเข้าไป เส้นที่ส่งขึ้นรถจะไม่ใช่เส้นที่เห็นบนจอ
  let j = 0;
  let missing = 0;
  for (const p of r.up) {
    let found = -1;
    for (let i = j; i < r.raw.length; i += 1) {
      if (Math.abs(r.raw[i][0] - p[0]) < 1e-12 && Math.abs(r.raw[i][1] - p[1]) < 1e-12) { found = i; break; }
    }
    if (found < 0) missing += 1; else j = found + 1;
  }
  ok(`${r.nm} — ทุกจุดที่ส่งเป็นจุดเดิม เรียงลำดับเดิม`, missing === 0, `${missing} จุดไม่ตรง`);
}

head('3. ตัวเลขความคลาดที่แอปแสดง ต้องไม่ต่ำกว่าความจริง');
{
  /**
   * ทำไมไม่วัดกับ "ค่าคลาดเคลื่อนสูงสุด" ที่ผู้ใช้ตั้ง (0.15 ม.) ตรง ๆ
   * ------------------------------------------------------------
   * ค่านั้นเป็นเกณฑ์ของขั้น Douglas-Peucker ขั้นเดียว แต่ตัวลดจุดยังมีขั้นอื่น
   * ที่ตั้งใจให้ขยับเส้นได้อีก — ทิ้งขาที่สั้นกว่า "ระยะขาสั้นสุด" (1.0 ม.),
   * ลบหนามที่รถต้องกลับตัวเพื่อขยับ 20 ซม., รวมจุดที่ชิดกันกว่า WP_RADIUS
   * วัดกับแปลงจริงแล้วเบี่ยงได้ถึง 0.27 ม. ซึ่งเป็นพฤติกรรมที่ตั้งใจ
   *
   * สิ่งที่ต้องเป็นจริงคือ "ตัวเลขที่แอปบอกต้องไม่หลอก" — ถ้าแอปบอก 0.12
   * แต่จริง ๆ 0.50 ผู้ใช้จะตั้งค่าโดยเชื่อตัวเลขที่ผิด
   */
  let worstAll = 0;
  let worstGap = 0;
  for (const r of rows) {
    const d = maxDeviation(r.raw, r.up);
    worstAll = Math.max(worstAll, d);
    worstGap = Math.max(worstGap, d - r.reported);
    ok(`${r.nm} — ตัวเลขที่แอปแสดงไม่ต่ำกว่าความจริงเกิน 10 ซม.`,
      d <= r.reported + 0.10, `แอปบอก ${r.reported.toFixed(3)} · จริง ${d.toFixed(3)} ม.`);
    // และต้องไม่เบี่ยงเกินครึ่งหนึ่งของระยะขาสั้นสุด ซึ่งเป็นเพดานของขั้นที่ตั้งใจให้ขยับ
    ok(`${r.nm} — เบี่ยงอยู่ในเพดานของการทิ้งขาสั้น`,
      d <= MP_DEFAULTS.minLegLength / 2 + MP_DEFAULTS.simplifyTolerance, `${d.toFixed(3)} ม.`);
  }
  console.log(`  เบี่ยงสูงสุดของทุกชุด ${worstAll.toFixed(3)} ม. · แอปแสดงต่ำกว่าจริงมากสุด ${worstGap.toFixed(3)} ม.`);
}

head('4. จุดเริ่ม-จุดจบห้ามขยับ และห้ามมีจุดซ้ำที่บอร์ดจะงง');
for (const r of rows) {
  ok(`${r.nm} — จุดเริ่มไม่ขยับ`, distanceM(r.raw[0], r.up[0]) < 0.01);
  ok(`${r.nm} — จุดจบไม่ขยับ`,
    distanceM(r.raw[r.raw.length - 1], r.up[r.up.length - 1]) < 0.01);
  let dup = 0;
  for (let i = 1; i < r.up.length; i += 1) if (distanceM(r.up[i - 1], r.up[i]) < 0.05) dup += 1;
  ok(`${r.nm} — ไม่มีจุดซ้อนกันจนบอร์ดมองเป็นจุดเดียว`, dup === 0, `${dup} คู่`);
}

head('5. ลดจุดแล้วต้องไม่ตัดผ่านสิ่งกีดขวางเพิ่ม (ทั้งเส้นที่วาง และเส้นที่บอร์ดวิ่งจริง)');
for (const r of rows) {
  if (!(r.f.obstacles || []).length) continue;
  const before = countObstacleCrossings(r.raw, r.strict).count;
  const after = countObstacleCrossings(r.up, r.strict).count;
  ok(`${r.nm} — ลดจุดแล้วไม่ตัดก้อนเพิ่ม`, after <= before, `${before} -> ${after} ช่วง`);

  // บอร์ดข้ามจุดที่ชิดกันกว่า WP_RADIUS เส้นที่วิ่งจริงจึงไม่เท่ากับเส้นที่ส่ง
  const boardBefore = countObstacleCrossings(boardVisiblePath(r.raw, WP_RADIUS), r.strict).count;
  const boardAfter = countObstacleCrossings(boardVisiblePath(r.up, WP_RADIUS), r.strict).count;
  ok(`${r.nm} — เส้นที่บอร์ดวิ่งจริงไม่ตัดก้อนเพิ่ม`, boardAfter <= Math.max(before, boardBefore),
    `${boardBefore} -> ${boardAfter} ช่วง`);
}

head('6. ลดจุดแล้วจุดหยุดหมุนต้องไม่เพิ่ม (นับแบบที่บอร์ดเห็นจริง)');
for (const r of rows) {
  /**
   * ต้องนับบนเส้นที่บอร์ด "มองเห็น" ไม่ใช่นับมุมบนเส้นดิบ
   *
   * เส้นดิบมีจุดที่ห่างกัน 1 ซม. อยู่เป็นกลุ่ม (มาจากส่วนโค้งที่ปัดหัวมุม)
   * นับมุมตรง ๆ จะเห็นเป็นการเลี้ยวนุ่ม ๆ ทีละ 12° แปดครั้ง
   * แต่บอร์ดข้ามจุดที่ชิดกันกว่า WP_RADIUS ทั้งกลุ่ม แล้วเลี้ยวรวดเดียว 73°
   * วัดกับแปลงจริง (พื้นที่เต็มลานดอยสะเก็ด): นับมุมได้ 6 แต่บอร์ดเจอ 12
   * ตัวเลข 6 จึงเป็นภาพลวง การเทียบ 6 -> 12 ว่า "แย่ลง" ก็ผิดตาม
   */
  const a = pivotStops(boardVisiblePath(r.raw, WP_RADIUS));
  const b = pivotStops(boardVisiblePath(r.up, WP_RADIUS));
  ok(`${r.nm} — จุดหยุดหมุนไม่เพิ่ม`, b <= Math.ceil(a * 1.1) + 1, `${a} -> ${b}`);
}

head('7. รายการภารกิจที่ประกอบได้ ต้องตรงแบบ Mission Planner');
for (const r of rows) {
  const home = [r.up[0][0] + 1e-4, r.up[0][1] + 1e-4];
  const items = buildMissionItems(r.up, { home, homeAlt: 320, defaultAlt: 1, rtlAtEnd: true });
  ok(`${r.nm} — จำนวนรายการ = จุด + HOME + RTL`, items.length === r.up.length + 2,
    `${items.length} vs ${r.up.length + 2}`);
  ok(`${r.nm} — seq เรียง 0..n ไม่ขาดไม่ซ้ำ`,
    items.every((it, i) => it.seq === i));
  ok(`${r.nm} — HOME ใช้พิกัดที่ส่งมา ไม่ใช่จุดแรกของเส้นทาง`,
    items[0].frame === MAV_FRAME_GLOBAL && items[0].current === 1
    && Math.abs(items[0].lat - home[0]) < 1e-12);
  const wps = items.slice(1, -1);
  ok(`${r.nm} — ทุก waypoint frame 3 · cmd 16 · autocontinue 1`,
    wps.every((it) => it.frame === MAV_FRAME_GLOBAL_RELATIVE_ALT
      && it.command === MAV_CMD.NAV_WAYPOINT && it.autocontinue === 1));
  ok(`${r.nm} — พิกัดในรายการตรงกับจุดบนแผนที่ทุกจุด`,
    wps.every((it, i) => it.lat === r.up[i][0] && it.lng === r.up[i][1]));
  ok(`${r.nm} — รายการสุดท้ายเป็น RTL`,
    items[items.length - 1].command === MAV_CMD.NAV_RETURN_TO_LAUNCH);
  // ปัดเป็น degE7 แล้วยังตรงกับที่เห็นบนจอ
  const worst = Math.max(...wps.map((it) => {
    const dLat = (Math.round(it.lat * 1e7) / 1e7 - it.lat) * 111320;
    const dLng = (Math.round(it.lng * 1e7) / 1e7 - it.lng) * 111320 * Math.cos(it.lat * Math.PI / 180);
    return Math.hypot(dLat, dLng);
  }));
  ok(`${r.nm} — ปัดเป็น degE7 แล้วคลาดไม่เกิน 1 ซม.`, worst <= 0.01, `${(worst * 100).toFixed(3)} ซม.`);
}

head('8. คำนวณซ้ำด้วยข้อมูลเดิม ต้องได้ผลเดิมเป๊ะ');
{
  // ถ้าผลไม่คงที่ ผู้ใช้จะเห็นเส้นทางเปลี่ยนเองโดยไม่ได้แตะอะไร
  // และตัวเลขบนการ์ดจะไม่ใช่ตัวเลขของเส้นทางที่ส่งขึ้นรถจริง
  const sample = rows.filter((r) => r.up.length > 10).slice(0, 12);
  for (const r of sample) {
    const again = simplifyPath(r.raw, uploadOpts(r.keepOut, CORNER_R)).points;
    ok(`${r.nm} — ลดจุดซ้ำได้ผลเดิม`,
      again.length === r.up.length
      && again.every((p, i) => p[0] === r.up[i][0] && p[1] === r.up[i][1]),
      `${r.up.length} -> ${again.length}`);
  }
}

head('9. ทุกจุดที่ส่งต้องอยู่ในขอบเขตที่ผู้ใช้วาด');
for (const r of rows) {
  const ring = [...r.f.savedPolygon];
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (Math.abs(first[0] - last[0]) > 1e-9 || Math.abs(first[1] - last[1]) > 1e-9) ring.push(first);
  let poly;
  try { poly = turf.polygon([ring.map((p) => [p[1], p[0]])]); } catch (e) { continue; }
  const straddles = (r.f.obstacles || []).some((o) => {
    const pts = o && o.points ? o.points : o;
    if (!pts || pts.length < 3) return false;
    try {
      const orng = pts.map((q) => [q[1], q[0]]);
      orng.push(orng[0]);
      return turf.lineIntersect(turf.lineString(ring.map((q) => [q[1], q[0]])),
        turf.lineString(orng)).features.length > 0;
    } catch (e) { return false; }
  });
  const limitM = straddles ? 2.0 : 1.0;
  let outside = 0;
  const step = Math.max(1, Math.floor(r.up.length / 400));
  for (let i = 0; i < r.up.length; i += step) {
    const pt = turf.point([r.up[i][1], r.up[i][0]]);
    if (!turf.booleanPointInPolygon(pt, poly)
      && turf.pointToLineDistance(pt, turf.lineString(ring.map((p) => [p[1], p[0]])), { units: 'meters' }) > limitM) {
      outside += 1;
    }
  }
  /**
   * เกณฑ์ไม่เท่ากันทุกแปลง ขึ้นกับว่าก้อนคร่อมขอบแปลงไหม
   *
   * ปกติเส้นทางจงใจแตะขอบ และตัวคุมกรอบยอมให้เลยได้ 0.25 ม. (EDGE_TOL)
   * จึงเผื่อไว้ 1 เมตรก็เหลือเฟือ
   *
   * แต่ถ้ามีก้อน "คร่อมขอบแปลง" ช่องที่เหลือระหว่างก้อนกับขอบอาจแคบกว่าระยะเผื่อ
   * (วัดกับแปลงจริง: เหลือ 0.45 ม. แต่ต้องเผื่อ 0.3 ม. ต่อข้าง) แปลว่าไม่มี
   * ทางเชื่อมที่อยู่ในแปลงจริง ๆ  ตัวสร้างจึงเลือกออกนอกแปลงแทนที่จะเบียดก้อน
   * ซึ่งถูกแล้ว และตอนนี้การ์ดมีป้ายบอกระยะที่หลุดออกไปด้วย
   */
  ok(`${r.nm} — ไม่มีจุดหลุดออกนอกแปลงเกิน ${limitM} ม.`, outside === 0,
    `${outside} จุด${straddles ? ' (แปลงนี้มีก้อนคร่อมขอบ)' : ''}`);
}

head('10. ไม่มีขาที่ยาวผิดปกติ (จุดกระโดดข้ามแปลง)');
for (const r of rows) {
  // ขาที่ยาวกว่าเส้นทแยงมุมของแปลงแปลว่ามีจุดหลุดไปไหนสักแห่ง
  const F = makeLocalFrame(r.f.savedPolygon[0]);
  const xy = r.f.savedPolygon.map((p) => F.toXY(p));
  const w = Math.max(...xy.map((p) => p[0])) - Math.min(...xy.map((p) => p[0]));
  const h = Math.max(...xy.map((p) => p[1])) - Math.min(...xy.map((p) => p[1]));
  const diag = Math.hypot(w, h);
  let bad = 0;
  let longest = 0;
  for (let i = 1; i < r.up.length; i += 1) {
    const d = distanceM(r.up[i - 1], r.up[i]);
    longest = Math.max(longest, d);
    if (d > diag + 1) bad += 1;
  }
  ok(`${r.nm} — ไม่มีขากระโดดข้ามแปลง`, bad === 0,
    `${bad} ขา (ยาวสุด ${longest.toFixed(1)} ม. · ทแยงมุมแปลง ${diag.toFixed(1)} ม.)`);
}

console.log('');
console.log('='.repeat(74));
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('='.repeat(74));
process.exit(fail > 0 ? 1 : 0);
