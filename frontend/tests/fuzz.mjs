// ==========================================================================
// ทดสอบแบบสุ่ม (fuzz) — สร้างแปลง/สิ่งกีดขวาง/ค่าตั้งแบบสุ่มหลายร้อยรอบ
// แล้วตรวจว่าคุณสมบัติสำคัญยังเป็นจริงเสมอ
//
// รันด้วย:  npm run test:fuzz
//
// คุณสมบัติที่ต้องเป็นจริงทุกรอบ
//   A. เส้นทางที่ส่งให้รถต้องไม่ทะลุเข้าไปในสิ่งกีดขวาง
//   B. ต้องไม่มีขาสั้นเรียงติดกันยาว ๆ (ต้นเหตุอาการรถเลื้อย)
//   C. ความยาวเส้นทางต้องไม่เพี้ยนเกิน 10%
//   D. export -> import ต้องได้พิกัดเดิมกลับมาเป๊ะ
//   E. ต้องไม่ throw และไม่ค้าง
// ==========================================================================
import * as turf from '@turf/turf';

import { generatePath } from '../src/lib/pathPlanner.js';
import { simplifyPath, buildKeepOut } from '../src/lib/simplify.js';
import { distanceM, pathLengthM } from '../src/lib/geo.js';
import {
  buildMissionItems, writeWaypointsFile, readWaypointsFile, itemsToPoints,
  writeMissionFile, readMissionFile,
} from '../src/lib/missionFormat.js';

const ROUNDS = Number(process.argv[2]) || 300;
const WP_RADIUS = 0.3;

// ---- ตัวสุ่มแบบกำหนด seed ได้ เพื่อให้ทำซ้ำได้เมื่อเจอปัญหา ----
let seed = Number(process.argv[3]) || 20260803;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const between = (a, b) => a + rnd() * (b - a);
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

const BASE = [18.81, 98.955];
const M_PER_DEG_LAT = 110946;
const M_PER_DEG_LNG = 105000;
const offset = (dxM, dyM) => [BASE[0] + dyM / M_PER_DEG_LAT, BASE[1] + dxM / M_PER_DEG_LNG];

/** สุ่มรูปหลายเหลี่ยมนูนรอบจุดศูนย์กลาง */
function randomPolygon(cx, cy, radiusM, vertices) {
  const pts = [];
  for (let i = 0; i < vertices; i += 1) {
    const ang = (i / vertices) * Math.PI * 2 + between(-0.15, 0.15);
    const r = radiusM * between(0.65, 1.0);
    pts.push(offset(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r));
  }
  return pts;
}

const closeRing = (coords) => {
  const r = [...coords];
  const f = r[0];
  const l = r[r.length - 1];
  if (Math.abs(f[0] - l[0]) > 1e-9 || Math.abs(f[1] - l[1]) > 1e-9) r.push(f);
  return r.map((p) => [p[1], p[0]]);
};

function deepestObstacleBreach(pts, obstacles) {
  if (pts.length < 2 || obstacles.length === 0) return 0;
  let worst = 0;
  const line = turf.lineString(pts.map((p) => [p[1], p[0]]));
  const len = turf.length(line, { units: 'meters' });
  const step = Math.max(0.25, len / 3000);
  const polys = obstacles.map((o) => turf.polygon([closeRing(o)]));
  const edges = polys.map((p) => turf.polygonToLine(p));
  for (let d = 0; d <= len; d += step) {
    const p = turf.along(line, d / 1000, { units: 'kilometers' });
    polys.forEach((poly, k) => {
      if (turf.booleanPointInPolygon(p, poly)) {
        worst = Math.max(worst, turf.pointToLineDistance(p, edges[k], { units: 'meters' }));
      }
    });
  }
  return worst;
}

function longestDenseRun(pts, threshold) {
  let run = 0;
  let longest = 0;
  for (let i = 0; i < pts.length - 1; i += 1) {
    if (distanceM(pts[i], pts[i + 1]) < threshold) {
      run += 1;
      longest = Math.max(longest, run);
    } else run = 0;
  }
  return longest;
}

const eqPts = (a, b) =>
  a.length === b.length && a.every((p, k) => Math.abs(p[0] - b[k][0]) < 1e-7 && Math.abs(p[1] - b[k][1]) < 1e-7);

// ---------------------------------------------------------------------------
console.log('==========================================================================');
console.log(`  ทดสอบแบบสุ่ม ${ROUNDS} รอบ  (seed = ${process.argv[3] || 20260803})`);
console.log('==========================================================================\n');

const failures = [];
let generated = 0;
let totalRaw = 0;
let totalSent = 0;
let worstBreach = 0;
let worstRun = 0;
let worstLenErr = 0;
let maxMs = 0;

for (let round = 1; round <= ROUNDS; round += 1) {
  const cfg = {
    fieldRadius: between(20, 160),
    vertices: Math.floor(between(3, 9)),
    obstacleCount: Math.floor(between(0, 6)),
    sweepSpacing: between(0.8, 6),
    sweepAngle: Math.floor(between(0, 180)),
    sweepDirection: pick(['horizontal', 'vertical']),
    sweepStartH: pick(['top', 'bottom']),
    sweepStartV: pick(['left', 'right']),
    tolerance: between(0.05, 0.4),
    minLegLength: between(0.4, 2.5),
  };

  const polygon = randomPolygon(0, 0, cfg.fieldRadius, cfg.vertices);
  const obstacles = [];
  for (let i = 0; i < cfg.obstacleCount; i += 1) {
    const r = cfg.fieldRadius * between(0.04, 0.18);
    const dist = cfg.fieldRadius * between(0, 0.5);
    const ang = between(0, Math.PI * 2);
    obstacles.push(randomPolygon(Math.cos(ang) * dist, Math.sin(ang) * dist, r, Math.floor(between(3, 10))));
  }

  const t0 = Date.now();
  let g;
  let s;
  try {
    g = generatePath({
      savedLine: [], savedPolygon: polygon, obstacles,
      sweepSpacing: cfg.sweepSpacing, sweepAngle: cfg.sweepAngle,
      sweepDirection: cfg.sweepDirection, sweepStartH: cfg.sweepStartH, sweepStartV: cfg.sweepStartV,
    });
    if (g.waypoints.length < 3) continue;

    const keepOut = buildKeepOut(obstacles, 0.3);
    s = simplifyPath(g.waypoints, { tolerance: cfg.tolerance, minLegLength: cfg.minLegLength, keepOut });
  } catch (e) {
    failures.push({ round, cfg, why: `throw: ${e.message}` });
    continue;
  }
  const ms = Date.now() - t0;
  maxMs = Math.max(maxMs, ms);

  generated += 1;
  totalRaw += g.waypoints.length;
  totalSent += s.points.length;

  // A. ไม่ทะลุสิ่งกีดขวาง
  const breach = deepestObstacleBreach(s.points, obstacles);
  worstBreach = Math.max(worstBreach, breach);
  if (breach > 0.05) failures.push({ round, cfg, why: `ทะลุสิ่งกีดขวาง ${breach.toFixed(3)} ม.` });

  // B. ไม่มีขาสั้นเรียงติดกันยาว
  const run = longestDenseRun(s.points, WP_RADIUS * 1.5);
  worstRun = Math.max(worstRun, run);
  if (run > 10) failures.push({ round, cfg, why: `ขาสั้นติดกัน ${run} ขา` });

  // C. ความยาวไม่เพี้ยน
  const rawLen = pathLengthM(g.waypoints);
  const newLen = pathLengthM(s.points);
  const lenErr = rawLen > 1 ? Math.abs(newLen - rawLen) / rawLen : 0;
  worstLenErr = Math.max(worstLenErr, lenErr);
  if (lenErr > 0.10) failures.push({ round, cfg, why: `ความยาวเพี้ยน ${(lenErr * 100).toFixed(1)}%` });

  // D. export / import
  try {
    const items = buildMissionItems(s.points, {
      home: [18.83, 98.96], homeAlt: 320, defaultAlt: 1.0, rtlAtEnd: round % 2 === 0,
    });
    if (!eqPts(s.points, itemsToPoints(readWaypointsFile(writeWaypointsFile(items))))) {
      failures.push({ round, cfg, why: '.waypoints round-trip ไม่ตรง' });
    }
    if (!eqPts(s.points, itemsToPoints(readMissionFile(writeMissionFile(items))))) {
      failures.push({ round, cfg, why: '.mission round-trip ไม่ตรง' });
    }
    if (!items.every((it, k) => it.seq === k)) failures.push({ round, cfg, why: 'seq ไม่เรียง' });
  } catch (e) {
    failures.push({ round, cfg, why: `export throw: ${e.message}` });
  }

  if (round % 50 === 0) process.stdout.write(`  ...${round}/${ROUNDS}\n`);
}

console.log(`\nสร้างเส้นทางสำเร็จ  : ${generated} / ${ROUNDS} รอบ`);
console.log(`จุดเฉลี่ย           : ${(totalRaw / generated).toFixed(0)} -> ${(totalSent / generated).toFixed(0)} จุด (ลด ${(100 - (totalSent / totalRaw) * 100).toFixed(0)}%)`);
console.log(`ทะลุสิ่งกีดขวางลึกสุด: ${worstBreach.toFixed(3)} ม.  (เกณฑ์ <= 0.05)`);
console.log(`ขาสั้นติดกันยาวสุด   : ${worstRun} ขา       (เกณฑ์ <= 10)`);
console.log(`ความยาวเพี้ยนสูงสุด  : ${(worstLenErr * 100).toFixed(2)}%    (เกณฑ์ <= 10%)`);
console.log(`เวลาคำนวณสูงสุด      : ${maxMs} ms`);

if (failures.length) {
  console.log(`\nพบปัญหา ${failures.length} รายการ (แสดง 10 รายการแรก):`);
  failures.slice(0, 10).forEach((f) => {
    console.log(`  รอบ ${f.round}: ${f.why}`);
    console.log(`     ${JSON.stringify(f.cfg)}`);
  });
} else {
  console.log('\nผ่านทุกข้อ');
}

console.log('==========================================================================');
process.exit(failures.length ? 1 : 0);
