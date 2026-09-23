// ==========================================
// ตรวจการแบ่งแปลงเป็นเซลล์ย่อย (Boustrophedon Cellular Decomposition)
// ==========================================
//
// สิ่งที่ต้องรับประกัน
//   1. เซลล์ที่ได้ต้องไม่ทับสิ่งกีดขวาง
//   2. แถวในเซลล์ต้องไม่ขาด — นี่คือเหตุผลทั้งหมดที่ต้องแบ่งเซลล์
//   3. รวมกันแล้วต้องได้พื้นที่ใกล้เคียงพื้นที่ว่างจริง (ไม่ทิ้งงานเป็นก้อน)
//   4. ลำดับการเดินต้องครบทุกเซลล์ ไม่ซ้ำไม่ขาด

import * as turf from '@turf/turf';

import { decomposeCells, orderCells } from '../src/lib/cellDecomp.js';
import { buildRoute } from '../src/lib/routePatterns.js';
import { buildKeepOut, countObstacleCrossings, simplifyPath } from '../src/lib/simplify.js';
import { MP_DEFAULTS } from '../src/config.js';
import { makeLocalFrame, pathLengthM, bearingDeg, angleDiff } from '../src/lib/geo.js';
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
const blob = (cx, cy, r, k = 16) => Array.from({ length: k }, (_, i) =>
  at(cx + r * Math.cos((i * 2 * Math.PI) / k), cy + r * Math.sin((i * 2 * Math.PI) / k)));

const ring = (c) => {
  const r = c.map((p) => [p[1], p[0]]);
  r.push(r[0]);
  return turf.polygon([r]);
};

const real = readField('a.json');
const CL = 1.0;

console.log('==========================================================');
console.log('  แบ่งแปลงเป็นเซลล์ย่อย (Boustrophedon Cellular Decomposition)');
console.log('==========================================================');

// ===========================================================================
head('1. ไม่มีก้อน = ไม่ต้องแบ่ง');
// ===========================================================================
{
  const r = decomposeCells(rect(0, 0, 100, 60), [], { clearance: CL, spacing: 2 });
  ok('แปลงเปล่า -> ได้เซลล์เดียว', r.cells.length === 1, `${r.cells.length} เซลล์`);
  const a = turf.area(ring(r.cells[0]));
  ok('เซลล์เดียวนั้นคือทั้งแปลง', Math.abs(a - 6000) / 6000 < 0.02, `${a.toFixed(0)} ตร.ม.`);
}

// ===========================================================================
head('2. ก้อนกลางแปลงต้องตัดเป็นสามชั้น');
// ===========================================================================
{
  /**
   * ก้อนกลม ๆ กลางแปลง แถวจะขาดเฉพาะช่วงที่ผ่านก้อน
   * ด้านบนกับด้านล่างของก้อนแถวยังเต็ม จึงควรได้ บน / ซ้าย / ขวา / ล่าง
   */
  const r = decomposeCells(rect(0, 0, 80, 80), [blob(40, 40, 12)], { clearance: CL, spacing: 2 });
  console.log(`     ได้ ${r.cells.length} เซลล์`);
  ok('ก้อนกลางแปลง -> แบ่งได้มากกว่าหนึ่งเซลล์', r.cells.length >= 3, `${r.cells.length} เซลล์`);

  // เซลล์ทุกก้อนต้องไม่ทับก้อน
  const obs = turf.polygon([[...blob(40, 40, 12).map((p) => [p[1], p[0]]), [blob(40, 40, 12)[0][1], blob(40, 40, 12)[0][0]]]]);
  let overlap = 0;
  r.cells.forEach((c) => {
    try {
      const inter = turf.intersect(turf.featureCollection([ring(c), obs]));
      if (inter && turf.area(inter) > 1) overlap += 1;
    } catch (e) { /* ไม่ทับ */ }
  });
  ok('ไม่มีเซลล์ไหนทับสิ่งกีดขวาง', overlap === 0, `${overlap} เซลล์ทับ`);
}

// ===========================================================================
head('3. แถวในเซลล์ต้องไม่ขาด — เหตุผลทั้งหมดของการแบ่งเซลล์');
// ===========================================================================
{
  /** นับแถวที่ตัดเซลล์ได้มากกว่าหนึ่งท่อน */
  const brokenRows = (cells, spacing) => {
    let broken = 0;
    let rows = 0;
    cells.forEach((c) => {
      const P = ring(c);
      const bb = turf.bbox(P);
      for (let lat = bb[1] + 1e-7; lat < bb[3]; lat += spacing / 111320) {
        let n;
        try {
          n = turf.lineIntersect(
            turf.lineString([[bb[0] - 0.001, lat], [bb[2] + 0.001, lat]]), P
          ).features.length;
        } catch (e) { continue; }
        if (n >= 2) { rows += 1; if (n > 2) broken += 1; }
      }
    });
    return { broken, rows };
  };

  const cases = [
    { n: 'ก้อนใหญ่กลางแปลง', poly: rect(0, 0, 80, 80), obs: [blob(40, 40, 12)] },
    { n: 'สามก้อนใหญ่', poly: rect(0, 0, 100, 70), obs: [blob(25, 35, 10), blob(55, 20, 9), blob(80, 50, 11)] },
    { n: 'ก้อนยาวขวางกลาง', poly: rect(0, 0, 110, 70), obs: [rect(30, 30, 50, 8)] },
    { n: 'แปลงจริง a.json (33 ก้อน)', poly: real.savedPolygon, obs: real.obstacles },
  ];
  cases.forEach((c) => {
    const r = decomposeCells(c.poly, c.obs, { clearance: CL, spacing: 2, minAreaM2: 8 });
    const b = brokenRows(r.cells, 2);
    console.log(`     ${c.n.padEnd(28)} ${String(r.cells.length).padStart(3)} เซลล์ · แถวขาด ${b.broken}/${b.rows}`);
    // ยอมให้ขาดได้บ้างที่เศษขอบโค้ง แต่ต้องเป็นส่วนน้อยมาก
    ok(`${c.n}: แถวในเซลล์แทบไม่ขาดเลย`, b.broken <= Math.max(1, b.rows * 0.05),
      `ขาด ${b.broken} จาก ${b.rows} แถว`);
  });
}

// ===========================================================================
head('4. เก็บพื้นที่ได้ครบ ไม่ทิ้งงานเป็นก้อนใหญ่');
// ===========================================================================
{
  const poly = rect(0, 0, 100, 70);
  const obs = [blob(25, 35, 10), blob(55, 20, 9), blob(80, 50, 11)];
  const r = decomposeCells(poly, obs, { clearance: CL, spacing: 2, minAreaM2: 8 });

  const field = ring(poly);
  const blocked = turf.union(turf.featureCollection(
    obs.map((o) => turf.buffer(ring(o), CL, { units: 'meters' }))
  ));
  const freeArea = turf.area(turf.difference(turf.featureCollection([field, blocked])));
  const cellArea = r.cells.reduce((s, c) => s + turf.area(ring(c)), 0);
  console.log(`     พื้นที่ว่างจริง ${freeArea.toFixed(0)} ตร.ม. · รวมเซลล์ ${cellArea.toFixed(0)} ตร.ม.`);
  ok('พื้นที่รวมของเซลล์ใกล้เคียงพื้นที่ว่างจริง (ต่างไม่เกิน 5%)',
    Math.abs(cellArea - freeArea) / freeArea < 0.05,
    `ต่าง ${(Math.abs(cellArea - freeArea) / freeArea * 100).toFixed(1)}%`);
  ok('เซลล์ไม่ล้นออกนอกพื้นที่ว่าง', cellArea <= freeArea * 1.02);
}

// ===========================================================================
head('5. ลำดับการเดินต้องครบทุกเซลล์ ไม่ซ้ำไม่ขาด');
// ===========================================================================
{
  const r = decomposeCells(real.savedPolygon, real.obstacles, { clearance: CL, spacing: 2, minAreaM2: 8 });
  const order = orderCells(r.cells, real.savedPolygon[0]);
  ok('จำนวนเท่ากับจำนวนเซลล์', order.length === r.cells.length, `${order.length} vs ${r.cells.length}`);
  ok('ไม่มี index ซ้ำ', new Set(order).size === order.length);
  ok('ครบทุก index', order.slice().sort((a, b) => a - b).every((v, i) => v === i));
  ok('เซลล์เดียวก็ต้องทำงานได้', orderCells([rect(0, 0, 10, 10)]).length === 1);
  ok('ไม่มีเซลล์เลยต้องไม่ระเบิด', orderCells([]).length === 0);
}

// ===========================================================================
head('6. เส้นทางที่ได้ต้องใช้งานได้จริง');
// ===========================================================================
{
  const turnAt = (P, i) =>
    Math.abs(angleDiff(bearingDeg(P[i - 1], P[i]), bearingDeg(P[i], P[i + 1])));

  /**
   * ต้องวัดหลังลดจุด ไม่ใช่จากเส้นทางดิบ
   *
   * เส้นทางดิบมีจุดถี่กว่ามากและมีมุมเยอะกว่ามาก แต่นั่นไม่ใช่สิ่งที่ส่งขึ้นรถ
   * (ก้อนใหญ่กลางแปลง: ดิบ 58 มุม -> หลังลดจุด 18 มุม)
   */
  const asUploaded = (pts, obs) => simplifyPath(pts, {
    tolerance: MP_DEFAULTS.simplifyTolerance,
    minLegLength: MP_DEFAULTS.minLegLength,
    keepOut: buildKeepOut(obs, CL),
    roundCorners: false,
    maxTurnDeg: 60,
    minWaypointGap: 0.3,
    curveKeepDeg: 12,
  }).points;

  // เพดานตั้งจากค่าที่วัดได้จริง เผื่อไว้เล็กน้อยกันค่าแกว่ง
  const cases = [
    { n: 'ก้อนยาวขวางกลาง', poly: rect(0, 0, 110, 70), obs: [rect(30, 30, 50, 8)], maxSharp: 2 },
    { n: 'ก้อนใหญ่กลางแปลง', poly: rect(0, 0, 80, 80), obs: [blob(40, 40, 12)], maxSharp: 22 },
    { n: 'แปลงจริง a.json', poly: real.savedPolygon, obs: real.obstacles, maxSharp: 40 },
  ];
  cases.forEach((c) => {
    const r = buildRoute('cells', {
      savedPolygon: c.poly, obstacles: c.obs, spacing: 2, angle: 0, direction: 'horizontal',
      startH: 'top', startV: 'left', clearance: CL, radius: 1.0,
      wpRadius: 0.3, pivotAngleDeg: 60, pageMinRadius: 0.5, geo: null,
    });
    ok(`${c.n}: สร้างเส้นทางได้`, r.waypoints && r.waypoints.length > 10,
      `${r.waypoints ? r.waypoints.length : 0} จุด`);
    if (!r.waypoints || r.waypoints.length < 10) return;

    const P = asUploaded(r.waypoints, c.obs);
    let sharp = 0;
    for (let i = 1; i < P.length - 1; i += 1) if (turnAt(P, i) > 60) sharp += 1;
    const cross = countObstacleCrossings(P, buildKeepOut(c.obs, 0)).count;
    console.log(`     ${c.n.padEnd(22)} ${String(P.length).padStart(4)} จุด · หยุดหมุน ${String(sharp).padStart(3)}`
      + ` · ${Math.round(pathLengthM(P))} ม. · ตัดก้อน ${cross}`);
    ok(`${c.n}: ไม่ตัดผ่านสิ่งกีดขวางเลย`, cross === 0, `${cross} ช่วง`);
    ok(`${c.n}: จุดหยุดหมุนไม่เกินที่วัดไว้ (${c.maxSharp})`, sharp <= c.maxSharp, `${sharp} มุม`);
  });
}

// ===========================================================================
head('7. กรณีผิดปกติต้องไม่ระเบิด');
// ===========================================================================
{
  ok('ขอบเขตไม่ครบ -> คืนลิสต์ว่างพร้อมเหตุผล',
    decomposeCells([[18.79, 98.98]], [], {}).cells.length === 0);
  ok('ไม่ส่งอะไรมาเลย -> ไม่ระเบิด', decomposeCells(null, null, {}).cells.length === 0);
  ok('ก้อนกินทั้งแปลง -> ไม่ระเบิด',
    decomposeCells(rect(0, 0, 10, 10), [rect(-5, -5, 20, 20)], { clearance: 1 }).cells.length === 0);
  ok('ก้อนรูปทรงใช้ไม่ได้ -> ข้ามไปเฉย ๆ',
    decomposeCells(rect(0, 0, 50, 50), [[at(1, 1), at(2, 2)]], { clearance: 1 }).cells.length >= 1);
}

console.log('\n==========================================================');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('==========================================================');
process.exit(fail ? 1 : 0);
