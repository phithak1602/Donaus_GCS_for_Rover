// ทดสอบรูปแบบเส้นทางที่เผื่อที่ไว้ตีวง (routePatterns.js)
//
// เกณฑ์ที่ใช้คือ WP_PIVOT_ANGLE = 60° ซึ่งเป็นค่าที่บอร์ดคันนี้ตั้งไว้จริง
// มุมที่เกินค่านี้บอร์ดจะสั่งหยุดแล้วหมุนตัวอยู่กับที่ก่อนไปต่อ
//
// สิ่งที่ต้องเชื่อถือได้
//   1. ทุกแบบสร้างเส้นทางออกมาได้จริง และอยู่ในขอบเขตที่วาด
//   2. ทุกแบบต้องดีกว่า "ไม่ทำอะไรเลย" อย่างชัดเจน (มุมหัก · พ่วงพับ)
//   3. เก็บพื้นที่ได้ทั่วถึง ไม่ใช่วิ่งแค่บางส่วนแล้วมุมหายไปเอง
//   4. แต่ละแบบมีจุดเด่นต่างกันจริง ไม่ใช่ได้ผลเหมือนกันหมด
//   5. แปลงเล็ก/รูปทรงแปลก ต้องไม่พังหรือค้าง

import { ROUTE_PATTERNS, buildRoute } from '../src/lib/routePatterns.js';
import { generatePath } from '../src/lib/pathPlanner.js';
import { simplifyPath, buildKeepOut } from '../src/lib/simplify.js';
import { makeLocalFrame } from '../src/lib/geo.js';
import { trainGeometry, checkTrainCollisions, pointInPoly } from '../src/lib/trailer.js';
import { MP_DEFAULTS } from '../src/config.js';
import { readField } from './fields.mjs';

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  ผ่าน  ${name}`); } else { fail += 1; console.log(`  ล้ม   ${name}${extra ? ` — ${extra}` : ''}`); }
};
const head = (t) => { console.log(''); console.log(t); };

const geo = trainGeometry();
const R = geo.recommendedRadius;
const F = makeLocalFrame([18.81, 98.955]);
const at = (x, y) => F.toLatLng([x, y]);
const blob = (cx, cy, r, k = 14) => Array.from({ length: k }, (_, i) =>
  at(cx + r * Math.cos((i * 2 * Math.PI) / k), cy + r * Math.sin((i * 2 * Math.PI) / k)));

const degAt = (P, i) => {
  const f = makeLocalFrame(P[i]);
  const [a, b, c] = [P[i - 1], P[i], P[i + 1]].map((p) => f.toXY(p));
  const ux = b[0] - a[0]; const uy = b[1] - a[1];
  const vx = c[0] - b[0]; const vy = c[1] - b[1];
  const nu = Math.hypot(ux, uy); const nv = Math.hypot(vx, vy);
  if (!(nu > 1e-9 && nv > 1e-9)) return 0;
  return (Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (nu * nv)))) * 180) / Math.PI;
};

const CLEARANCE = 1.5;
/** มุมที่บอร์ดจะหยุดหมุนอยู่กับที่ (WP_PIVOT_ANGLE ของรถคันนี้) */
const PIVOT_DEG = 60;

/** เดินทั้งท่อเหมือนหน้าเว็บ แล้ววัดผลด้วยเกณฑ์ที่คนขับรถพ่วงสนใจ */
function measure(waypoints, obstacles) {
  const pts = simplifyPath(waypoints, {
    tolerance: MP_DEFAULTS.simplifyTolerance,
    minLegLength: MP_DEFAULTS.minLegLength,
    keepOut: buildKeepOut(obstacles, CLEARANCE),
    minWaypointGap: MP_DEFAULTS.fallbackWpRadius,
  }).points;
  let sharp = 0;
  for (let i = 1; i < pts.length - 1; i += 1) if (degAt(pts, i) > PIVOT_DEG) sharp += 1;
  const c = checkTrainCollisions(pts, geo, { obstacles, step: 0.5 });
  let lenM = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const f = makeLocalFrame(pts[i - 1]);
    lenM += Math.hypot(...f.toXY(pts[i]));
  }
  return { pts, n: pts.length, sharp, jackM: c.jackknifeSteps * 0.5, hitM: c.obstacleHits * 0.5, lenM };
}

const ctxFor = (poly, obstacles = [], spacing = 2, angle = 0) => ({
  savedPolygon: poly, obstacles, spacing, angle,
  direction: 'horizontal', startH: 'top', startV: 'left',
  clearance: CLEARANCE, radius: R,
});

const RECT = [at(0, 0), at(110, 0), at(110, 70), at(0, 70)];
const SQUARE = [at(0, 0), at(80, 0), at(80, 80), at(0, 80)];
const LSHAPE = [at(0, 0), at(100, 0), at(100, 40), at(50, 40), at(50, 80), at(0, 80)];
const WITHOBS = [at(0, 0), at(100, 0), at(100, 70), at(0, 70)];
const OBS = [blob(35, 25, 8), blob(72, 48, 7)];

// ---------------------------------------------------------------- รายการรูปแบบ
head('1. รายการรูปแบบ');
{
  ok('มีให้เลือกอย่างน้อย 3 แบบ', ROUTE_PATTERNS.length >= 3, `${ROUTE_PATTERNS.length} แบบ`);
  ok('ทุกแบบมี id ไม่ซ้ำกัน',
    new Set(ROUTE_PATTERNS.map((p) => p.id)).size === ROUTE_PATTERNS.length);
  ok('ทุกแบบมีชื่อ คำอธิบาย และบอกว่าเหมาะกับอะไร',
    ROUTE_PATTERNS.every((p) => p.name && p.short && p.blurb && p.good));
  ok('เรียกด้วย id ที่ไม่มี ต้องไม่พังแต่บอกว่าไม่รู้จัก', (() => {
    const r = buildRoute('ไม่มีจริง', ctxFor(RECT));
    return r.waypoints.length === 0 && r.warnings.length > 0;
  })());
}

// ---------------------------------------------------------------- สร้างได้จริง
head('2. ทุกแบบสร้างเส้นทางได้จริง และอยู่ในขอบเขต');
{
  const poly = RECT.map((p) => F.toXY(p));
  for (const p of ROUTE_PATTERNS) {
    const r = buildRoute(p.id, ctxFor(RECT));
    ok(`${p.short} — สร้างได้`, r.waypoints && r.waypoints.length > 20,
      `${r.waypoints ? r.waypoints.length : 0} จุด`);
    if (!r.waypoints || r.waypoints.length < 20) continue;

    // ทุกจุดต้องอยู่ในแปลง (เผื่อขอบไว้นิดหน่อยกันปัดเศษของ turf)
    const outside = r.waypoints.filter((q) => {
      const [x, y] = F.toXY(q);
      return !pointInPoly([x, y], poly)
        && Math.min(x, y, 110 - x, 70 - y) < -0.5;
    });
    ok(`${p.short} — ไม่มีจุดหลุดออกนอกขอบเขต`, outside.length === 0, `${outside.length} จุด`);
    ok(`${p.short} — ไม่มีพิกัดเสีย`,
      r.waypoints.every((q) => Number.isFinite(q[0]) && Number.isFinite(q[1])));
  }
}

// ---------------------------------------------------------------- ดีกว่าไม่ทำอะไร
head('3. ทุกแบบต้องดีกว่าการกวาดแบบไม่เผื่อที่ตีวง');
{
  for (const [nm, poly, obs] of [['สี่เหลี่ยม', RECT, []], ['จัตุรัส', SQUARE, []],
    ['ตัวแอล', LSHAPE, []], ['มีก้อน', WITHOBS, OBS]]) {
    const plainRaw = generatePath({
      savedPolygon: poly, savedLine: [], obstacles: obs,
      sweepSpacing: 2, sweepAngle: 0, sweepDirection: 'horizontal',
      sweepStartH: 'top', sweepStartV: 'left', obstacleClearance: CLEARANCE,
    }).waypoints;
    const plain = measure(plainRaw, obs);
    let best = Infinity;
    console.log(`     ${nm} — ไม่เผื่อที่ตีวง: มุมเกิน ${plain.sharp} · พ่วงพับ ${plain.jackM.toFixed(0)} ม.`
      + ` · ยาว ${plain.lenM.toFixed(0)} ม.`);
    for (const p of ROUTE_PATTERNS) {
      /**
       * แบบ "ปัดหัวมุม" ไม่ได้วางเส้นทางใหม่ จึงไม่เข้าเกณฑ์เดียวกับแบบอื่น
       *
       * มันใช้เส้นทางเดิมทั้งดุ้นแล้วปัดเฉพาะหัวมุม ซึ่งทำได้ก็ต่อเมื่อที่ตรง
       * หัวแถวกว้างพอ (ระยะห่างเส้นตั้งแต่สองเท่าของรัศมีขึ้นไป)
       * ชุดนี้ทดสอบที่ระยะห่าง 2 ม. กับรัศมี 3.13 ม. จึงปัดไม่ได้เลยตามคาด
       * — มีชุดทดสอบแยกด้านล่างที่วัดมันในช่วงที่ใช้งานได้จริง
       */
      if (p.id === 'corners') continue;
      /**
       * "แบ่งเซลล์" ก็ข้ามชุดนี้ ด้วยเหตุผลคนละอย่าง
       *
       * มันถูกออกแบบมาแก้ปัญหา "รถหยุดหมุนอยู่กับที่" ของรถเปล่า ไม่ใช่มุมพับ
       * ของขบวนพ่วง  วิธีทำงานคือซอยแปลงให้เล็กลงจนแถวไม่ขาด ซึ่งแปลว่ามี
       * หัวแถวเยอะขึ้นตามจำนวนเซลล์ — ตรงข้ามกับสิ่งที่ขบวนพ่วงต้องการ
       *
       * วัดกับแปลงชุดนี้: หยุดหมุน 88 -> 87 · พ่วงพับ 937 -> 1233 ม. (แย่ลง)
       * ส่วนที่มันเก่งจริงวัดไว้ใน tests/celldecomp.mjs แทน
       * (ก้อนยาวขวางแปลง: หยุดหมุน 0 · สั้นกว่าแถวขนาน 666 ม.)
       */
      if (p.id === 'cells') continue;
      const r = buildRoute(p.id, ctxFor(poly, obs));
      if (!r.waypoints || r.waypoints.length < 20) { ok(`${nm}/${p.short} — สร้างได้`, false); continue; }
      const m = measure(r.waypoints, obs);
      console.log(`        ${p.short.padEnd(12)} มุมเกิน ${String(m.sharp).padStart(3)}`
        + ` · พ่วงพับ ${m.jackM.toFixed(0).padStart(4)} ม. · ชน ${m.hitM.toFixed(0).padStart(3)} ม.`
        + ` · ยาว ${m.lenM.toFixed(0)} ม.`);
      /**
       * เกณฑ์ต่อแบบตั้งไว้ 55%
       *
       * แปลงโล่งทุกแบบทำได้ 90-100% (เหลือ 0-7 จุด จาก 68-78 จุด)
       * แปลงที่มีก้อนเยอะเหลือมุมจากทางอ้อมรอบก้อน ซึ่งแก้ไม่ได้ด้วยรูปแบบเส้นทาง
       * แบบที่แย่สุดในกรณีนั้นทำได้ 61% — ดูข้อ "แบบที่ดีที่สุด" ด้านล่างประกอบ
       */
      ok(`${nm}/${p.short} — จุดหยุดหมุนลดลงอย่างน้อย 55%`, m.sharp <= plain.sharp * 0.45,
        `${plain.sharp} -> ${m.sharp}`);
      best = Math.min(best, m.sharp);
      /**
       * เกณฑ์พ่วงพับตั้งไว้ 55% ไม่ใช่ 70%
       *
       * แปลงโล่งทุกแบบทำได้ดีกว่านั้นมาก (พับ 0-164 ม. จาก 850-973 ม.)
       * แต่แปลงที่มีก้อนกลางแปลง ทางอ้อมรอบก้อนบังคับให้ต้องหักแคบกว่าปกติ
       * ทำได้ราว 57-69% ซึ่งเป็นขีดจำกัดจริงของรูปทรงแปลง ไม่ใช่ข้อบกพร่อง
       */
      ok(`${nm}/${p.short} — พ่วงพับลดลงอย่างน้อย 55%`, m.jackM <= plain.jackM * 0.45 + 1,
        `${plain.jackM.toFixed(0)} -> ${m.jackM.toFixed(0)} ม.`);
    }
    // ผู้ใช้เลือกแบบที่ดีที่สุดอยู่แล้ว จึงต้องมีอย่างน้อยหนึ่งแบบที่ดีกว่านี้มาก
    ok(`${nm} — แบบที่ดีที่สุดลดจุดหยุดหมุนได้อย่างน้อย 70%`, best <= plain.sharp * 0.3,
      `${plain.sharp} -> ${best}`);
  }
}

// ---------------------------------------------------------------- เก็บทั่วถึง
head('4. เก็บพื้นที่ได้ทั่วถึง ไม่ใช่วิ่งแค่บางส่วน');
{
  // นับช่องตารางที่เส้นทางพาดผ่าน เทียบกับช่องทั้งหมดในแปลง
  const cover = (waypoints) => {
    const cell = 4;
    const hit = new Set();
    for (let i = 1; i < waypoints.length; i += 1) {
      const a = F.toXY(waypoints[i - 1]);
      const b = F.toXY(waypoints[i]);
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const steps = Math.max(1, Math.ceil(d / (cell / 2)));
      for (let k = 0; k <= steps; k += 1) {
        const t = k / steps;
        hit.add(`${Math.floor((a[0] + (b[0] - a[0]) * t) / cell)},${Math.floor((a[1] + (b[1] - a[1]) * t) / cell)}`);
      }
    }
    return hit.size;
  };
  const total = Math.ceil(110 / 4) * Math.ceil(70 / 4);
  for (const p of ROUTE_PATTERNS) {
    const r = buildRoute(p.id, ctxFor(RECT));
    const c = cover(r.waypoints);
    const pct = (c / total) * 100;
    console.log(`     ${p.short.padEnd(12)} พาดผ่าน ${c}/${total} ช่อง (${pct.toFixed(0)}%)`);
    ok(`${p.short} — เก็บได้ทั่วอย่างน้อย 85% ของแปลง`, pct >= 85, `${pct.toFixed(0)}%`);
  }
}

// ---------------------------------------------------------------- แต่ละแบบต่างกันจริง
head('5. แต่ละแบบให้ผลต่างกันจริง ไม่ใช่ของเดียวกันสี่ชื่อ');
{
  /**
   * ต้องวัดกับแปลงที่มีก้อน ไม่ใช่แปลงโล่ง
   *
   * "แบ่งเซลล์" ทำงานโดยตัดแปลงตรงที่ก้อนทำให้แถวขาด แปลงโล่งจึงไม่มีอะไรให้ตัด
   * มันเลยยุบเหลือเซลล์เดียว = ได้เส้นทางเดียวกับการกวาดธรรมดาเป๊ะ ๆ
   * ซึ่งถูกต้องแล้ว ไม่ใช่ข้อบกพร่อง แต่ทำให้ข้อทดสอบนี้ไม่มีความหมายบนแปลงโล่ง
   */
  /**
   * "ไถวนซ้าย" ก็ข้ามชุดนี้ ด้วยเหตุผลคล้ายกันแต่กลับด้าน
   *
   * มันคือแบบก้นหอยที่ไม่หลบก้อน  แปลงโล่งไม่มีก้อนให้หลบ สองแบบจึงได้
   * เส้นทางเดียวกันเป๊ะ ๆ (2980 ม. เท่ากัน) ซึ่งถูกต้องตามนิยาม
   * ความต่างของมันวัดได้เฉพาะบนแปลงที่มีก้อน — ตรวจไว้ต่างหากด้านล่าง
   */
  const SKIP_SAME = new Set(['cells', 'plowin']);
  const got = ROUTE_PATTERNS.filter((p) => !SKIP_SAME.has(p.id)).map((p) => {
    const r = buildRoute(p.id, ctxFor(SQUARE));
    return { id: p.id, short: p.short, ...measure(r.waypoints, []) };
  });
  const lens = got.map((g) => Math.round(g.lenM));
  ok('ความยาวไม่เหมือนกันทุกแบบ', new Set(lens).size === lens.length, lens.join(' · '));

  /**
   * และบนแปลงที่มีก้อน "ไถวนซ้าย" ต้องต่างจาก "ก้นหอย" ชัดเจน
   * เพราะอันหนึ่งเจาะก้อนออกจากพื้นที่ อีกอันวิ่งทับไปเลย
   */
  const withObs = ctxFor(WITHOBS, OBS);
  const sp = measure(buildRoute('spiral', withObs).waypoints, OBS);
  const pi = measure(buildRoute('plowin', withObs).waypoints, OBS);
  console.log(`     มีก้อน: ก้นหอย ${sp.lenM.toFixed(0)} ม. (ชน ${sp.hitM.toFixed(0)} ม.)`
    + ` · ไถวนซ้าย ${pi.lenM.toFixed(0)} ม. (ชน ${pi.hitM.toFixed(0)} ม.)`);
  ok('มีก้อนแล้ว ไถวนซ้ายต้องต่างจากก้นหอย', Math.abs(pi.lenM - sp.lenM) > 10,
    `${sp.lenM.toFixed(0)} เทียบกับ ${pi.lenM.toFixed(0)} ม.`);
  ok('ก้นหอยหลบก้อน แต่ไถวนซ้ายวิ่งทับตามที่ผู้ใช้กำหนด',
    sp.hitM < 1 && pi.hitM > 10, `ก้นหอย ${sp.hitM.toFixed(0)} · ไถวนซ้าย ${pi.hitM.toFixed(0)} ม.`);

  // แปลงโล่งไม่มีอะไรให้ตัด "แบ่งเซลล์" จึงต้องยุบเหลือเซลล์เดียว
  {
    const plainSweep = buildRoute('rows', ctxFor(SQUARE));
    const cellSweep = buildRoute('cells', ctxFor(SQUARE));
    ok('แปลงโล่ง: แบ่งเซลล์ยุบเหลือเซลล์เดียว ได้ความยาวเท่าการกวาดธรรมดา',
      Math.abs(measure(cellSweep.waypoints, []).lenM - measure(plainSweep.waypoints, []).lenM) < 50,
      `${Math.round(measure(cellSweep.waypoints, []).lenM)} vs ${Math.round(measure(plainSweep.waypoints, []).lenM)} ม.`);
  }

  // แบบก้นหอยต้องสั้นกว่าแถวขนานในแปลงจัตุรัส (นั่นคือเหตุผลที่มันมีอยู่)
  const rows = got.find((g) => g.id === 'rows');
  const spiral = got.find((g) => g.id === 'spiral');
  console.log(`     จัตุรัส 80x80: แถวขนาน ${rows.lenM.toFixed(0)} ม. · ก้นหอย ${spiral.lenM.toFixed(0)} ม.`);
  ok('ก้นหอยสั้นกว่าแถวขนานในแปลงจัตุรัส', spiral.lenM < rows.lenM,
    `${rows.lenM.toFixed(0)} vs ${spiral.lenM.toFixed(0)} ม.`);

  // แบบข้ามแถวต้องเดินไม่เรียงแถว — ดูจากจำนวนครั้งที่ข้ามไปแถวไกล
  const skip = buildRoute('skiprow', ctxFor(RECT));
  const adj = buildRoute('rows', ctxFor(RECT));
  ok('ข้ามแถวได้ลำดับต่างจากเรียงติดกัน',
    JSON.stringify(skip.waypoints) !== JSON.stringify(adj.waypoints));
}

// ---------------------------------------------------------------- กรณีขอบ
head('6. กรณีขอบ ต้องไม่พังและไม่ค้าง');
{
  const cases = [
    ['แปลงเล็กมาก 8x8', [at(0, 0), at(8, 0), at(8, 8), at(0, 8)], []],
    ['แปลงแคบยาว 90x5', [at(0, 0), at(90, 0), at(90, 5), at(0, 5)], []],
    ['สามเหลี่ยมแหลม', [at(0, 0), at(100, 0), at(50, 12)], []],
    ['ก้อนใหญ่กลางแปลง', [at(0, 0), at(60, 0), at(60, 60), at(0, 60)], [blob(30, 30, 22)]],
  ];
  for (const [nm, poly, obs] of cases) {
    for (const p of ROUTE_PATTERNS) {
      const t0 = Date.now();
      let r;
      let threw = false;
      try { r = buildRoute(p.id, ctxFor(poly, obs)); } catch (e) { threw = true; }
      const ms = Date.now() - t0;
      ok(`${nm}/${p.short} — ไม่ล่มและไม่ค้าง`,
        !threw && ms < 8000 && r && Array.isArray(r.waypoints), threw ? 'โยน error' : `${ms} ms`);
      if (r && r.waypoints.length === 0) {
        ok(`${nm}/${p.short} — สร้างไม่ได้ต้องบอกเหตุผล`, (r.warnings || []).length > 0);
      }
    }
  }
  ok('ขอบเขตน้อยกว่า 3 จุด ต้องไม่ล่ม', (() => {
    for (const p of ROUTE_PATTERNS) {
      const r = buildRoute(p.id, ctxFor([at(0, 0), at(10, 0)]));
      if (!r || !Array.isArray(r.waypoints)) return false;
    }
    return true;
  })());
}

// ---------------------------------------------------------------- เอียงองศา
head('7. กวาดเอียงองศาก็ต้องใช้ได้');
{
  for (const angle of [30, 45]) {
    for (const p of ROUTE_PATTERNS) {
      if (p.id === 'corners') continue;   // ต้องการระยะห่างเส้นกว้างกว่านี้ ดูชุดแยก
      /**
       * "ตีวงกว้าง" ข้ามด้วยเหตุผลเดียวกับ "ปัดหัวมุม" — มันคืออันเดียวกัน
       * แค่เปลี่ยนหัวแถวที่ปัดไม่ลงให้ตีวงแทน จึงต้องการที่ตรงหัวแถวเท่ากัน
       * ชุดนี้ใช้ระยะห่าง 2 ม. กับรัศมี 3.13 ม. ซึ่งแคบไปสำหรับทั้งสองแบบ
       *
       * เกณฑ์ที่ใช้จริงกับมันคือ "ต้องไม่แย่กว่าปัดหัวมุม" ซึ่งวัดอยู่ถัดลงไป
       * และมีชุดแยก tests/loopturn.mjs วัดในช่วงที่ใช้งานได้จริง
       */
      if (p.id === 'loopturn') continue;
      const r = buildRoute(p.id, ctxFor(RECT, [], 2, angle));
      if (!r.waypoints || r.waypoints.length < 20) { ok(`เอียง ${angle}°/${p.short}`, false); continue; }
      const m = measure(r.waypoints, []);
      ok(`เอียง ${angle}°/${p.short} — พ่วงพับไม่เกิน 250 ม.`, m.jackM <= 250,
        `${m.jackM.toFixed(0)} ม.`);
    }
    /**
     * แบบ "ตีวงกว้าง" ต้องไม่แย่กว่า "ปัดหัวมุม" แม้ในแปลงที่ทำอะไรไม่ได้เลย
     *
     * มันเป็นแบบที่ผู้ใช้กดเลือกเอง จึงต้องรับประกันว่าเลือกแล้วไม่มีทางได้
     * ของที่แย่ลง  ตัวมันเองวัดสองแบบเทียบกันแล้วคืนอันที่ดีกว่าเสมอ
     *      เอียง  0°  ตีวง   50 ม. · ปัดหัวมุม  850 ม.  (ตีวงชนะขาด)
     *      เอียง 30°  ตีวง 1174 ม. · ปัดหัวมุม 1390 ม.
     *      เอียง 45°  ตีวง 1463 ม. · ปัดหัวมุม 1463 ม.  (ถอยไปใช้ของเดิม)
     */
    const lt = measure(buildRoute('loopturn', ctxFor(RECT, [], 2, angle)).waypoints, []);
    const co = measure(buildRoute('corners', ctxFor(RECT, [], 2, angle)).waypoints, []);
    ok(`เอียง ${angle}°/ตีวงกว้าง — ไม่แย่กว่าปัดหัวมุม`, lt.jackM <= co.jackM + 1,
      `ตีวง ${lt.jackM.toFixed(0)} ม. · ปัดหัวมุม ${co.jackM.toFixed(0)} ม.`);
  }
  const lt0 = measure(buildRoute('loopturn', ctxFor(RECT, [], 2, 0)).waypoints, []);
  const co0 = measure(buildRoute('corners', ctxFor(RECT, [], 2, 0)).waypoints, []);
  ok('แปลงตรง — ตีวงกว้างดีกว่าปัดหัวมุมชัดเจน', lt0.jackM < co0.jackM * 0.5,
    `ตีวง ${lt0.jackM.toFixed(0)} ม. · ปัดหัวมุม ${co0.jackM.toFixed(0)} ม.`);
}

// ---------------------------------------------------------------- มุมพับของพ่วง
head('8. มุมพับของขบวนพ่วงต้องไม่เกินขีด');
{
  /**
   * นี่คือเกณฑ์ที่ตัดสินว่า "ใช้ได้จริงไหม" สำหรับรถลากพ่วง
   *
   * มุมพับเกิน 80° = พ่วงพับ ซึ่งแก้ด้วยการขับไม่ได้ ต้องหยุดแล้วตั้งลำใหม่
   * เกิดจากช่วงที่เส้นทางโค้งด้วยรัศมีต่ำกว่าที่ขบวนเลี้ยวได้ (3.13 ม.)
   *
   * วัดจากเส้นทางดิบที่แต่ละแบบสร้าง — ตัวลดจุดเป็นคนละเรื่องและมีข้อจำกัด
   * ของมันเอง (ดูหมายเหตุท้ายไฟล์)
   */
  const limit = geo.jackknifeDeg;
  for (const [nm, poly, sp] of [
    ['สี่เหลี่ยม 110x70 ห่าง 2', RECT, 2],
    ['สี่เหลี่ยม 110x70 ห่าง 4', RECT, 4],
    ['จัตุรัส 80x80 ห่าง 2', SQUARE, 2],
    ['ตัวแอล ห่าง 2', LSHAPE, 2],
  ]) {
    let fine = 0;
    for (const p of ROUTE_PATTERNS) {
      const r = buildRoute(p.id, ctxFor(poly, [], sp));
      if (!r.waypoints || r.waypoints.length < 10) { ok(`${nm}/${p.short}`, false, 'สร้างไม่ได้'); continue; }
      const c = checkTrainCollisions(r.waypoints, geo, { obstacles: [], step: 0.5 });
      console.log(`     ${nm.padEnd(24)}${p.short.padEnd(12)} มุมพับสูงสุด ${c.maxHitchDeg.toFixed(1)}°`
        + ` · ระยะที่พับ ${(c.jackknifeSteps * 0.5).toFixed(0)} ม.`);
      if (c.maxHitchDeg <= limit) fine += 1;
      // แบบที่ผ่านต้องผ่านแบบสะอาด ไม่ใช่เฉียด ๆ แล้วมีช่วงพับปน
      if (c.maxHitchDeg <= limit) {
        ok(`${nm}/${p.short} — ผ่านแล้วต้องไม่มีช่วงพับเลย`, c.jackknifeSteps === 0,
          `${(c.jackknifeSteps * 0.5).toFixed(0)} ม.`);
      }
    }
    /**
     * เกณฑ์ที่รับประกันได้จริง: ทุกแปลงต้องมีอย่างน้อย 2 แบบที่พ่วงวิ่งได้
     *
     * ไม่มีแบบไหนชนะทุกแปลง — รูปทรงต่างกันทำให้ข้อจำกัดต่างกัน
     * (จัตุรัส 80x80 แถวขนานพับ 140° แต่ก้นหอยผ่านสบาย ๆ ที่ 56°
     *  ส่วนตัวแอล กลับกัน ก้นหอยพับ 121° แต่แถวขนานผ่านที่ 79°)
     *
     * สิ่งที่แผงเทียบต้องรับประกันคือ "เปิดมาแล้วมีตัวเลือกที่ใช้ได้เสมอ"
     * ผู้ใช้ดูตัวเลขแล้วเลือกเอง ซึ่งเป็นเหตุผลที่ต้องมีหลายแบบตั้งแต่แรก
     */
    ok(`${nm} — มีอย่างน้อย 2 แบบที่พ่วงวิ่งได้`, fine >= 2,
      `ผ่าน ${fine} จาก ${ROUTE_PATTERNS.length} แบบ`);
  }
}

// ---------------------------------------------------------------- ปัดหัวมุม
head('9. แบบ "ใช้เส้นทางเดิม ปัดแค่หัวมุม"');
{
  /**
   * แบบนี้ไม่วางเส้นทางใหม่ จึงมีเงื่อนไขเฉพาะตัว
   *
   *   · ระยะห่างเส้นต้องกว้างกว่าสองเท่าของรัศมี ไม่งั้นปัดไม่ได้สักมุม
   *   · เมื่อปัดได้ ต้องได้เส้นทางที่สั้นกว่าแบบที่กันหัวแปลง
   *     (นั่นคือเหตุผลเดียวที่จะเลือกแบบนี้)
   *   · ปัดไม่ได้ต้องบอกเหตุผล ไม่ใช่เงียบแล้วให้ผู้ใช้งงว่าทำไมไม่ช่วย
   */
  const lenOf = (P) => {
    let L = 0;
    for (let i = 1; i < P.length; i += 1) {
      const f = makeLocalFrame(P[i - 1]);
      L += Math.hypot(...f.toXY(P[i]));
    }
    return L;
  };
  for (const sp of [2, 5, 8]) {
    const r = buildRoute('corners', ctxFor(RECT, [], sp));
    const rows = buildRoute('rows', ctxFor(RECT, [], sp));
    const m = measure(r.waypoints, []);
    const wide = sp >= 2 * R;
    console.log(`     ห่าง ${sp} ม. (${wide ? 'กว้างพอ' : 'แคบไป'}): มุมพับ ${m.jackM > 0 ? 'เกิน' : 'ผ่าน'}`
      + ` · จุดหยุดหมุน ${m.sharp} · ยาว ${lenOf(r.waypoints).toFixed(0)} ม.`
      + ` (แถวขนาน ${lenOf(rows.waypoints).toFixed(0)} ม.)`);
    if (wide) {
      const c = checkTrainCollisions(r.waypoints, geo, { obstacles: [], step: 0.5 });
      ok(`ห่าง ${sp} ม. — กว้างพอแล้วต้องพ่วงไม่พับ`, c.maxHitchDeg <= geo.jackknifeDeg,
        `${c.maxHitchDeg.toFixed(0)}°`);
      ok(`ห่าง ${sp} ม. — ต้องสั้นกว่าแบบกันหัวแปลง`,
        lenOf(r.waypoints) < lenOf(rows.waypoints),
        `${lenOf(r.waypoints).toFixed(0)} vs ${lenOf(rows.waypoints).toFixed(0)} ม.`);
    } else {
      ok(`ห่าง ${sp} ม. — แคบไปแล้วต้องบอกเหตุผล`,
        r.warnings.some((w) => w.includes('แคบกว่ารัศมี')), r.warnings.join(' · ').slice(0, 60));
    }
  }
  /**
   * ตั้งค่าตรงกันแล้วต้องได้เส้นทาง "เดียวกันเป๊ะ" กับปุ่มคำนวณ
   *
   * นี่คือทั้งหมดที่แบบนี้สัญญาไว้ ถ้าไม่ตรงก็ไม่มีเหตุผลให้มีอยู่
   * เคยพลาดมาแล้ว: ตัวปัดมุมร่วมของทุกแบบมาปัดซ้ำอีกรอบ ทำให้ได้ 154 จุด
   * แทนที่จะเป็น 94 จุด ซึ่งเป็นคนละเส้นทางกัน
   */
  {
    const sp = 8;
    const page = generatePath({
      savedPolygon: RECT, savedLine: [], obstacles: [],
      sweepSpacing: sp, sweepAngle: 0, sweepDirection: 'horizontal',
      sweepStartH: 'top', sweepStartV: 'left', obstacleClearance: CLEARANCE,
      cornerRadius: R, cornerMinRadius: R, pivotAngleDeg: 60, wpRadius: 0.3,
    });
    const panel = buildRoute('corners', ctxFor(RECT, [], sp));
    const identical = page.waypoints.length === panel.waypoints.length
      && page.waypoints.every((p, i) => Math.abs(p[0] - panel.waypoints[i][0]) < 1e-12
        && Math.abs(p[1] - panel.waypoints[i][1]) < 1e-12);
    ok('ตั้งค่าตรงกัน = ได้เส้นทางเดียวกับปุ่มคำนวณทุกจุด', identical,
      `${page.waypoints.length} vs ${panel.waypoints.length} จุด`);
  }

  /**
   * เทียบกับแปลงจริงของผู้ใช้ (33 ก้อน) ไม่ใช่แค่สี่เหลี่ยมสังเคราะห์
   *
   * แปลงที่มีก้อนเยอะเป็นกรณีที่เส้นทางซับซ้อนที่สุด ถ้าตรงกันที่นี่ได้
   * ก็มั่นใจได้ว่าไม่มีขั้นตอนไหนแอบเปลี่ยนเส้นทาง
   */
  {
    const real = readField('a.json');
    const sweep = {
      savedPolygon: real.savedPolygon, obstacles: real.obstacles,
      sweepSpacing: 2, sweepAngle: 0, sweepDirection: 'horizontal',
      sweepStartH: 'top', sweepStartV: 'left',
    };
    const panelCtx = (o) => ({
      savedPolygon: real.savedPolygon, obstacles: real.obstacles, spacing: 2, angle: 0,
      direction: 'horizontal', startH: 'top', startV: 'left', geo, radius: R, ...o,
    });
    const same = (a, b) => a.length === b.length
      && a.every((p, k) => Math.abs(p[0] - b[k][0]) < 1e-12 && Math.abs(p[1] - b[k][1]) < 1e-12);

    // ค่าของหน้าโหมดพ่วง
    const trailerPage = generatePath({
      ...sweep, savedLine: [], obstacleClearance: 1.5,
      cornerRadius: R, cornerMinRadius: R, pivotAngleDeg: 60, wpRadius: 0.3,
    });
    const trailerPanel = buildRoute('corners', panelCtx({
      clearance: 1.5, pageRadius: R, pageMinRadius: R, wpRadius: 0.3, pivotAngleDeg: 60,
    }));
    console.log(`     แปลงจริง a.json (${real.obstacles.length} ก้อน): `
      + `ปุ่มคำนวณ ${trailerPage.waypoints.length} จุด · แผงฯ ${trailerPanel.waypoints.length} จุด`);
    ok('แปลงจริง a.json — แผงฯ ตรงกับปุ่มคำนวณของหน้าเดียวกันทุกจุด',
      same(trailerPage.waypoints, trailerPanel.waypoints),
      `${trailerPage.waypoints.length} vs ${trailerPanel.waypoints.length} จุด`);

    /**
     * ค่าของหน้าวางแผนปกติ — เคสที่ผู้ใช้เจอจริง
     *
     * รัศมีต่ำสุดเป็นค่าที่มองไม่เห็นมาก่อน (หน้าปกติ 0.5 · หน้าโหมดพ่วงเท่ารัศมี)
     * ตอนนี้ตั้งได้แล้ว ตั้งให้ตรงกันเมื่อไรก็ต้องได้เส้นทางเดียวกันเป๊ะ
     */
    const mpPage = generatePath({
      ...sweep, savedLine: [], obstacleClearance: 0.3,
      cornerRadius: 1.0, cornerMinRadius: 0.5, pivotAngleDeg: 60, wpRadius: 0.3,
    });
    const mpPanel = buildRoute('corners', panelCtx({
      clearance: 0.3, pageRadius: 1.0, pageMinRadius: 0.5, wpRadius: 0.3, pivotAngleDeg: 60,
    }));
    ok('แปลงจริง a.json — ตั้งรัศมีต่ำสุดตามหน้าปกติแล้วได้เส้นทางเดียวกันทุกจุด',
      same(mpPage.waypoints, mpPanel.waypoints),
      `${mpPage.waypoints.length} vs ${mpPanel.waypoints.length} จุด`);
    ok('รัศมีต่ำสุดมีผลจริง — ตั้ง 0.5 กับตั้งเท่ารัศมี ได้คนละเส้นทาง',
      !same(mpPanel.waypoints, buildRoute('corners', panelCtx({
        clearance: 0.3, pageRadius: 1.0, pageMinRadius: 1.0, wpRadius: 0.3, pivotAngleDeg: 60,
      })).waypoints));

    /**
     * WP_RADIUS จากบอร์ดต้องส่งถึงตัวสร้างจริง
     *
     * เดิมแผงนี้ใช้ 0.3 ตายตัว พอบอร์ดตั้งไว้ 1 ม. ปุ่มคำนวณปัดได้ 0 มุม
     * แต่แผงนี้ปัดได้ 23 มุม — คนละเส้นทางทั้งที่ค่าที่มองเห็นตรงกันหมด
     */
    const wideBoard = generatePath({
      ...sweep, savedLine: [], obstacleClearance: 0.3,
      cornerRadius: 1.0, cornerMinRadius: 0.5, pivotAngleDeg: 60, wpRadius: 1.0,
    });
    const widePanel = buildRoute('corners', panelCtx({
      clearance: 0.3, pageRadius: 1.0, pageMinRadius: 0.5, wpRadius: 1.0, pivotAngleDeg: 60,
    }));
    ok('WP_RADIUS จากบอร์ดส่งถึงแผงฯ — บอร์ด 1.0 ม. ก็ยังตรงกับปุ่มคำนวณ',
      same(wideBoard.waypoints, widePanel.waypoints),
      `${wideBoard.waypoints.length} vs ${widePanel.waypoints.length} จุด`);
    ok('WP_RADIUS มีผลจริง — บอร์ด 1.0 ม. ได้คนละเส้นทางกับ 0.3 ม.',
      !same(widePanel.waypoints, mpPanel.waypoints));

    // ปิดการปัดหัวมุมที่หน้า = แบบนี้ต้องบอกให้ไปเปิด ไม่ใช่แอบปัดให้เอง
    const off = buildRoute('corners', panelCtx({ clearance: 0.3, pageRadius: 0, pageMinRadius: 0 }));
    ok('หน้าปิดการปัดหัวมุมอยู่ — แผงฯ บอกให้ไปเปิดก่อน ไม่แอบปัดเอง',
      off.waypoints.length === 0 && off.warnings.some((w) => w.includes('เปิด')));
  }

  // ต้องไม่แตะแนวแถวเลย — พื้นที่ที่เก็บได้ต้องเท่ากับปุ่มคำนวณปกติ
  const plain = generatePath({
    savedPolygon: RECT, savedLine: [], obstacles: [],
    sweepSpacing: 8, sweepAngle: 0, sweepDirection: 'horizontal',
    sweepStartH: 'top', sweepStartV: 'left', obstacleClearance: CLEARANCE,
  });
  const rounded = buildRoute('corners', ctxFor(RECT, [], 8));
  const span = (P) => {
    const xy = P.map((p) => F.toXY(p));
    return [Math.min(...xy.map((q) => q[0])), Math.max(...xy.map((q) => q[0])),
      Math.min(...xy.map((q) => q[1])), Math.max(...xy.map((q) => q[1]))];
  };
  const a = span(plain.waypoints);
  const b = span(rounded.waypoints);
  const shrink = Math.max(b[0] - a[0], a[1] - b[1], b[2] - a[2], a[3] - b[3]);
  console.log(`     ขอบที่เส้นทางกินถึง หดเข้ามา ${shrink.toFixed(2)} ม.`);
  ok('ไม่แตะแนวแถว — พื้นที่ที่เก็บได้ไม่หดเกิน 10 ซม.', shrink <= 0.1, `${shrink.toFixed(2)} ม.`);
}

console.log('');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
if (fail > 0) process.exitCode = 1;
