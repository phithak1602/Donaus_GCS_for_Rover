// ==========================================
// รูปแบบ "สลับครึ่งแปลงแบบสปริง"
// ==========================================
//
// สิ่งที่ผู้ใช้สั่งไว้
// ----------------
// เส้นทางเป็นวงยาว ๆ ซ้อนเหลื่อมกันทีละแถว เหมือนขดสปริงที่คลี่ออกมา
//
//      ┌──┬──┬──┬──┐        คู่ที่ 1 = แถว 0 กับแถวกลาง
//      │  │  │  │  │        คู่ที่ 2 = แถว 1 กับแถวถัดจากกลาง
//      └──┴──┴──┴──┘        ...เลื่อนไปทีละแถว
//
// หัวใจของแบบนี้คือ "ระยะข้างตอนกลับตัว" ซึ่งกว้างเท่าครึ่งแปลง แทนที่จะเป็น
// แค่ระยะห่างแถว  ขบวนพ่วงที่ต้องใช้รัศมี 3.13 ม. จึงกลับตัวได้สบาย ๆ
// ทั้งที่แถวห่างกันแค่ 2 ม.
//
// เกณฑ์ที่ชุดนี้ยึด
//   · แปลงโล่ง ต้องไม่มีจุดหยุดหมุนและพ่วงไม่พับเลย
//   · ทุกรอยต่อต้องมีระยะข้างกว้าง ไม่ใช่กว้างแค่บางจุด
//   · ห้ามหลุดออกนอกกรอบพื้นที่
//   · แปลงที่มีก้อนต้องเตือนตามที่วัดได้จริง ไม่ใช่เงียบ
//   · เพิ่มรูปแบบใหม่เท่านั้น ห้ามกระทบของเดิม

import * as turf from '@turf/turf';

import { ROUTE_PATTERNS, buildRoute } from '../src/lib/routePatterns.js';
import { simplifyPath, buildKeepOut } from '../src/lib/simplify.js';
import { makeLocalFrame, bearingDeg, angleDiff } from '../src/lib/geo.js';
import { trainGeometry, checkTrainCollisions } from '../src/lib/trailer.js';
import { MP_DEFAULTS } from '../src/config.js';
import { readField } from './fields.mjs';

let pass = 0;
let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`  ผ่าน  ${name}`); }
  else { fail += 1; console.log(`  ล้มเหลว  ${name} ${detail}`); }
};
const head = (s) => console.log(`\n--- ${s} ---`);

const F = makeLocalFrame([18.79, 98.98]);
const at = (x, y) => F.toLatLng([x, y]);
const rect = (x, y, w, h) => [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h)];
const blob = (cx, cy, r, k = 18) => Array.from({ length: k }, (_, i) =>
  at(cx + r * Math.cos((i * 2 * Math.PI) / k), cy + r * Math.sin((i * 2 * Math.PI) / k)));
const ringOf = (c) => {
  const r = c.map((p) => [p[1], p[0]]);
  r.push(r[0]);
  return turf.polygon([r]);
};

const geo = trainGeometry();
const R = geo.recommendedRadius;
const CL = 1.5;
const real = readField('a.json');

const ctxFor = (poly, obs = [], extra = {}) => ({
  savedPolygon: poly, obstacles: obs, spacing: 2, angle: 0, direction: 'horizontal',
  startH: 'top', startV: 'left', clearance: CL, radius: R,
  wpRadius: 0.3, pivotAngleDeg: 60, geo, ...extra,
});

/** เส้นทางแบบที่ส่งขึ้นรถจริง */
const asFlown = (waypoints, obs) => simplifyPath(waypoints, {
  tolerance: MP_DEFAULTS.simplifyTolerance,
  minLegLength: MP_DEFAULTS.minLegLength,
  keepOut: buildKeepOut(obs, CL),
  roundCorners: false,
  maxTurnDeg: 60,
  minWaypointGap: 0.3,
  curveKeepDeg: 12,
}).points;

const sharpOf = (P) => {
  let n = 0;
  for (let i = 1; i < P.length - 1; i += 1) {
    if (Math.abs(angleDiff(bearingDeg(P[i - 1], P[i]), bearingDeg(P[i], P[i + 1]))) > 60) n += 1;
  }
  return n;
};

const lenOf = (P) => {
  let L = 0;
  for (let i = 1; i < P.length; i += 1) {
    const f = makeLocalFrame(P[i - 1]);
    L += Math.hypot(...f.toXY(P[i]));
  }
  return L;
};

const outside = (P, poly) => {
  const ring = ringOf(poly);
  let worst = 0;
  P.forEach((q) => {
    const pt = turf.point([q[1], q[0]]);
    if (turf.booleanPointInPolygon(pt, ring)) return;
    const d = turf.pointToLineDistance(pt, turf.lineString(ring.geometry.coordinates[0]),
      { units: 'meters' });
    if (d > worst) worst = d;
  });
  return worst;
};

console.log('==========================================================');
console.log('  สลับครึ่งแปลงแบบสปริง');
console.log('==========================================================');

const FIELDS = [
  ['สี่เหลี่ยม 110x70', rect(0, 0, 110, 70), 70],
  ['จัตุรัส 80x80', rect(0, 0, 80, 80), 80],
  ['ยาวเรียว 150x30', rect(0, 0, 150, 30), 30],
];

// ===========================================================================
head('1. ระยะข้างตอนกลับตัวต้องกว้างเท่าครึ่งแปลง — หัวใจของแบบนี้');
// ===========================================================================
{
  /**
   * แถวห่างกันแค่ 2 ม. แต่ขบวนต้องใช้รัศมี 3.13 ม. จึงกลับตัวที่ระยะ 2 ม. ไม่ได้
   * แบบนี้จับคู่แถวข้ามครึ่งแปลง ระยะข้างจึงกลายเป็นครึ่งความกว้างของแปลง
   *
   * ต้องกว้าง "ทุกจุด" ไม่ใช่กว้างแค่บางจุด จึงตรวจค่าแคบที่สุดด้วย
   */
  FIELDS.forEach(([nm, poly, width]) => {
    const r = buildRoute('spring', ctxFor(poly));
    console.log(`     ${nm.padEnd(18)} ระยะข้าง ${r.narrowestTurnM.toFixed(0)}-`
      + `${r.widestTurnM.toFixed(0)} ม. · วง ${r.loops} จุด · ยาว ${lenOf(r.waypoints).toFixed(0)} ม.`);
    ok(`${nm} — รอยต่อที่แคบที่สุดยังกว้างกว่าสองเท่าของรัศมี`,
      r.narrowestTurnM > 2 * R, `${r.narrowestTurnM.toFixed(1)} ม. เทียบกับ ${(2 * R).toFixed(1)} ม.`);
    ok(`${nm} — ระยะข้างใกล้เคียงครึ่งความกว้างแปลง`,
      r.narrowestTurnM > width * 0.35, `${r.narrowestTurnM.toFixed(0)} ม. จากแปลงกว้าง ${width} ม.`);
    ok(`${nm} — ตีวงกลับได้ทุกรอยต่อ`, r.loops > 0 && r.narrowestTurnM > 0);
  });

  /**
   * เทียบกับแบบข้ามแถวซึ่งเป็นวิธีเดิมที่ใช้ขยายระยะข้าง
   * แบบข้ามแถวได้แค่สองเท่าของระยะห่างแถว (4 ม.) ซึ่งยังไม่พอ
   */
  const r = buildRoute('spring', ctxFor(rect(0, 0, 110, 70)));
  ok('กว้างกว่าแบบข้ามแถวหลายเท่า', r.narrowestTurnM > 4 * 4,
    `${r.narrowestTurnM.toFixed(0)} ม. เทียบกับ 4 ม. ของแบบข้ามแถว`);
}

// ===========================================================================
head('2. พื้นที่โล่ง — ต้องไม่มีจุดหยุดหมุนและพ่วงไม่พับเลย');
// ===========================================================================
{
  FIELDS.forEach(([nm, poly]) => {
    const r = buildRoute('spring', ctxFor(poly));
    const P = asFlown(r.waypoints, []);
    const c = checkTrainCollisions(P, geo, { obstacles: [], step: 0.5 });
    console.log(`     ${nm.padEnd(18)} หยุดหมุน ${sharpOf(P)} จุด`
      + ` · พ่วงพับ ${(c.jackknifeSteps * 0.5).toFixed(0)} ม.`);
    ok(`${nm} — ไม่มีจุดหยุดหมุน`, sharpOf(P) === 0, `${sharpOf(P)} จุด`);
    ok(`${nm} — พ่วงไม่พับเลย`, c.jackknifeSteps === 0, `${c.jackknifeSteps} ช่วง`);
  });

  // กวาดเอียงก็ต้องได้เหมือนกัน
  [30, 45].forEach((angle) => {
    const r = buildRoute('spring', ctxFor(rect(0, 0, 110, 70), [], { angle }));
    const P = asFlown(r.waypoints, []);
    const c = checkTrainCollisions(P, geo, { obstacles: [], step: 0.5 });
    console.log(`     เอียง ${angle}°          หยุดหมุน ${sharpOf(P)} จุด`
      + ` · พ่วงพับ ${(c.jackknifeSteps * 0.5).toFixed(0)} ม.`
      + ` · ระยะข้าง ${r.narrowestTurnM.toFixed(0)} ม.`);
    ok(`เอียง ${angle}° — พ่วงพับไม่เกิน 30 ม.`, c.jackknifeSteps * 0.5 <= 30,
      `${(c.jackknifeSteps * 0.5).toFixed(0)} ม.`);
  });
}

// ===========================================================================
head('3. ห้ามหลุดออกนอกกรอบพื้นที่');
// ===========================================================================
{
  /**
   * วงกลับกว้างเท่าครึ่งแปลงก็จริง แต่มันกินหัวแปลงแค่ประมาณรัศมีเดียว
   * (เลี้ยว 90° · วิ่งตรงข้ามหัวแปลง · เลี้ยว 90° อีกที) จึงยังอยู่ในกรอบได้
   */
  const CASES = [
    ...FIELDS.map(([nm, poly]) => [nm, poly, []]),
    ['ตัวแอล', [at(0, 0), at(100, 0), at(100, 40), at(50, 40), at(50, 80), at(0, 80)], []],
    ['มีก้อน', rect(0, 0, 110, 70), [blob(55, 35, 10)]],
    ['a.json', real.savedPolygon, real.obstacles],
  ];
  CASES.forEach(([nm, poly, obs]) => {
    const w = outside(buildRoute('spring', ctxFor(poly, obs)).waypoints, poly);
    ok(`${nm} — ไม่หลุดออกนอกกรอบ`, w <= 0.6, `ไกลสุด ${w.toFixed(2)} ม.`);
  });
}

// ===========================================================================
head('4. เก็บพื้นที่ได้ทั่วถึง');
// ===========================================================================
{
  const cover = (wps, w, h) => {
    const cell = 4;
    const hit = new Set();
    for (let i = 1; i < wps.length; i += 1) {
      const a = F.toXY(wps[i - 1]);
      const b = F.toXY(wps[i]);
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const steps = Math.max(1, Math.ceil(d / (cell / 2)));
      for (let k = 0; k <= steps; k += 1) {
        const t = k / steps;
        hit.add(`${Math.floor((a[0] + (b[0] - a[0]) * t) / cell)},`
          + `${Math.floor((a[1] + (b[1] - a[1]) * t) / cell)}`);
      }
    }
    return (hit.size / (Math.ceil(w / cell) * Math.ceil(h / cell))) * 100;
  };
  [['สี่เหลี่ยม 110x70', rect(0, 0, 110, 70), 110, 70],
    ['จัตุรัส 80x80', rect(0, 0, 80, 80), 80, 80]].forEach(([nm, poly, w, h]) => {
    const pct = cover(buildRoute('spring', ctxFor(poly)).waypoints, w, h);
    console.log(`     ${nm.padEnd(18)} พาดผ่าน ${pct.toFixed(0)}% ของแปลง`);
    ok(`${nm} — เก็บได้ทั่วอย่างน้อย 85%`, pct >= 85, `${pct.toFixed(0)}%`);
  });
}

// ===========================================================================
head('5. แปลงที่มีก้อน — ต้องเตือนตามที่วัดได้จริง');
// ===========================================================================
{
  /**
   * แถวยังเดินอ้อมก้อนตามปกติ (ต่างจากสองแบบรถไถที่ผู้ใช้สั่งให้ไม่สนก้อน)
   * แต่ทางอ้อมของเส้นทางตั้งต้นแนบเขตระยะเผื่อพอดีอยู่แล้ว พอขบวนพ่วง
   * กินวงเข้าด้านในตอนเลี้ยว ตัวพ่วงจึงเฉียดก้อน
   *
   * นี่เป็นข้อจำกัดจริง ไม่ใช่ของที่ซ่อนได้ จึงต้องวัดแล้วบอกไปเลย
   * พร้อมชี้ทางเลือกที่ทำได้ดีกว่า
   */
  const poly = rect(0, 0, 110, 70);
  const obs = [blob(55, 35, 10)];
  const r = buildRoute('spring', ctxFor(poly, obs));
  const w = (r.warnings || []).join(' | ');
  const c = checkTrainCollisions(r.waypoints, geo, { obstacles: obs, step: 0.5 });
  console.log(`     ขบวนเฉียดเขตเผื่อ ${(c.obstacleHits * 0.5).toFixed(0)} ม.`);
  console.log(`     ${w.slice(w.indexOf('ระวัง'), w.indexOf('ระวัง') + 150)}`);
  ok('เตือนเมื่อขบวนจะเฉียดก้อน', /ระวัง/.test(w), w.slice(0, 80));
  ok('บอกตัวเลขที่วัดได้จริง', /เฉียดเขตระยะเผื่ออย่างน้อย \d+ ม\./.test(w), w.slice(0, 120));
  ok('บอกด้วยว่าหลังย่อจุดจะมากกว่านี้', /หลังย่อจุด/.test(w), w.slice(0, 160));
  ok('ชี้ทางเลือกที่ดีกว่าในแปลงแบบนั้น', /ตีวงกว้าง/.test(w), w.slice(0, 120));

  // แปลงโล่งต้องไม่มีคำเตือนนี้
  const clean = buildRoute('spring', ctxFor(poly, []));
  ok('แปลงโล่งต้องไม่มีคำเตือนเรื่องก้อน',
    !(clean.warnings || []).some((x) => x.includes('ระวัง')),
    (clean.warnings || []).join(' | ').slice(0, 80));

  /**
   * และแถวต้องยังเดินอ้อมก้อนจริง ไม่ใช่พุ่งตรงทะลุ
   * ถ้าไม่อ้อม ความยาวจะเท่ากับตอนไม่มีก้อนเป๊ะ ๆ
   */
  ok('แถวยังเดินอ้อมก้อน ไม่ได้พุ่งตรงทะลุ',
    Math.abs(lenOf(r.waypoints) - lenOf(clean.waypoints)) > 10,
    `${lenOf(clean.waypoints).toFixed(0)} -> ${lenOf(r.waypoints).toFixed(0)} ม.`);
}

// ===========================================================================
head('6. ไม่กระทบรูปแบบอื่นเลย');
// ===========================================================================
{
  /**
   * ผู้ใช้ขอให้ "เพิ่มรูปแบบใหม่" เท่านั้น รูปแบบเดิมต้องได้ผลเท่าเดิมทุกอย่าง
   * ตัวเลขด้านล่างวัดไว้ก่อนเพิ่มแบบสปริง
   */
  const poly = rect(0, 0, 110, 70);
  const before = {
    rows: 4467, skiprow: 4372, spiral: 3605, loopturn: 4008, plow: 4943, plowin: 3605,
  };
  Object.entries(before).forEach(([id, want]) => {
    const got = lenOf(buildRoute(id, ctxFor(poly)).waypoints);
    ok(`รูปแบบ ${id} ยาวเท่าเดิม`, Math.abs(got - want) < 2,
      `${want} -> ${got.toFixed(0)} ม.`);
  });
  ok('มีรูปแบบ spring อยู่ในรายการ และ id ไม่ซ้ำใคร',
    ROUTE_PATTERNS.filter((p) => p.id === 'spring').length === 1);
  ok('ทุกรูปแบบยังมีชื่อ คำอธิบาย และบอกว่าเหมาะกับอะไรครบ',
    ROUTE_PATTERNS.every((p) => p.name && p.short && p.blurb && p.good && p.build));
}

// ===========================================================================
head('7. กรณีผิดปกติต้องไม่ระเบิด');
// ===========================================================================
{
  const safe = (name, ctx) => {
    let r;
    try { r = buildRoute('spring', ctx); } catch (e) { r = null; }
    ok(name, !!r && Array.isArray(r.waypoints)
      && r.waypoints.every((q) => Number.isFinite(q[0]) && Number.isFinite(q[1]))
      && (r.waypoints.length >= 3 || (r.warnings || []).length > 0));
  };
  safe('ขอบเขตไม่ครบ', ctxFor([at(0, 0), at(10, 0)]));
  safe('แปลงเล็กจนวางแถวไม่ได้', ctxFor(rect(0, 0, 3, 3)));
  safe('แปลงแคบมาก', ctxFor(rect(0, 0, 90, 4)));
  safe('รัศมีเป็นศูนย์', ctxFor(rect(0, 0, 60, 40), [], { radius: 0 }));
  safe('ระยะห่างเส้นใหญ่กว่าแปลง', ctxFor(rect(0, 0, 30, 20), [], { spacing: 50 }));
  safe('แถวเป็นเลขคี่', ctxFor(rect(0, 0, 60, 15)));
  safe('แปลงจริงที่ก้อนเยอะ', ctxFor(real.savedPolygon, real.obstacles));

  /**
   * แถวเป็นเลขคี่ต้องเก็บแถวที่เหลือได้ครบ ไม่ใช่ตกหล่นไปเฉย ๆ
   */
  const odd = buildRoute('spring', ctxFor(rect(0, 0, 60, 15)));
  const cov = new Set(odd.waypoints.map((q) => Math.round(F.toXY(q)[1])));
  console.log(`     แปลง 60x15 แถวคี่: พาดผ่าน ${cov.size} ระดับความสูง`);
  ok('แถวเป็นเลขคี่ก็ยังเก็บครบทั้งแปลง', cov.size >= 12, `${cov.size} ระดับ`);
}

console.log('\n==========================================================');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('==========================================================');
process.exit(fail ? 1 : 0);
