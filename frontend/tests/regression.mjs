// ==========================================================================
// ชุดทดสอบถดถอย (regression suite)
//
// รันด้วย:  npm run test
//
// ตรวจ 4 เรื่อง
//   1. รูปแบบไฟล์ .waypoints / .mission ตรงกับ Mission Planner
//   2. เส้นทางที่สร้าง: ความหนาแน่นของจุด, ไม่ทะลุสิ่งกีดขวาง, ไม่ออกนอกพื้นที่
//   3. Export / Import ครบวงจร
//   4. กรณีขอบ (ข้อมูลว่าง, จุดซ้ำ, ไฟล์เสีย)
// ==========================================================================
import fs from 'fs';
import path from 'path';
import * as turf from '@turf/turf';

import { generatePath } from '../src/lib/pathPlanner.js';
import { simplifyPath, auditPath, buildKeepOut } from '../src/lib/simplify.js';
import { distanceM, pathLengthM } from '../src/lib/geo.js';
import {
  buildMissionItems, writeWaypointsFile, readWaypointsFile, itemsToPoints,
  writeMissionFile, readMissionFile, parseMissionText,
} from '../src/lib/missionFormat.js';

const ROOT = path.resolve(process.cwd(), '..');
const MISSION_DIR = path.join(ROOT, 'backend', 'missions');
const files = fs.readdirSync(MISSION_DIR).filter((f) => f.endsWith('.json'));

// ค่าที่จูนไว้จริงของรถคันนี้ (v1_full.param)
const WP_RADIUS = 0.3;
const OPTS = { tolerance: 0.15, minLegLength: 1.0 };

let pass = 0;
let fail = 0;
const T = (name, cond, detail = '') => {
  if (cond) pass += 1;
  else {
    fail += 1;
    console.log('  x FAIL:', name, detail);
  }
};

const closeRing = (coords) => {
  const r = [...coords];
  const f = r[0];
  const l = r[r.length - 1];
  if (Math.abs(f[0] - l[0]) > 1e-9 || Math.abs(f[1] - l[1]) > 1e-9) r.push(f);
  return r.map((p) => [p[1], p[0]]);
};

/** สุ่มจุดตามเส้นทางแล้ววัดว่าเข้าไปในสิ่งกีดขวาง / ออกนอกพื้นที่ ลึกแค่ไหน */
function violations(pts, polygon, obstacles) {
  if (pts.length < 2) return { obs: 0, obsDepth: 0, out: 0, outDepth: 0 };
  const field = turf.polygon([closeRing(polygon)]);
  const obsPolys = obstacles.filter((o) => o.length >= 3).map((o) => turf.polygon([closeRing(o)]));
  const line = turf.lineString(pts.map((p) => [p[1], p[0]]));
  const len = turf.length(line, { units: 'meters' });
  const step = Math.max(0.2, len / 6000);

  let obs = 0;
  let obsDepth = 0;
  let out = 0;
  let outDepth = 0;
  const fieldEdge = turf.polygonToLine(field);
  const obsEdges = obsPolys.map((op) => turf.polygonToLine(op));

  for (let d = 0; d <= len; d += step) {
    const p = turf.along(line, d / 1000, { units: 'kilometers' });
    obsPolys.forEach((op, k) => {
      if (turf.booleanPointInPolygon(p, op)) {
        obs += 1;
        obsDepth = Math.max(obsDepth, turf.pointToLineDistance(p, obsEdges[k], { units: 'meters' }));
      }
    });
    if (!turf.booleanPointInPolygon(p, field)) {
      out += 1;
      outDepth = Math.max(outDepth, turf.pointToLineDistance(p, fieldEdge, { units: 'meters' }));
    }
  }
  return { obs, obsDepth, out, outDepth };
}

/** นับช่วงที่มีขาสั้นเรียงติดกัน — ตัวชี้วัดตรงที่สุดว่าเส้นทางจะทำให้รถเลื้อยไหม */
function denseRuns(pts, threshold) {
  const legs = [];
  for (let i = 0; i < pts.length - 1; i += 1) legs.push(distanceM(pts[i], pts[i + 1]));
  let runs = 0;
  let run = 0;
  let longest = 0;
  legs.forEach((d) => {
    if (d < threshold) {
      run += 1;
      if (run === 3) runs += 1;
      longest = Math.max(longest, run);
    } else run = 0;
  });
  return { runs, longest };
}

const THR = WP_RADIUS * 1.5;

console.log('==========================================================================');
console.log('  ชุดทดสอบถดถอย   (WP_RADIUS = 0.3 ตามค่าที่จูนไว้ใน v1_full.param)');
console.log('==========================================================================\n');

// ------------------------------------------------------------------ 1
console.log('[1] รูปแบบไฟล์ Mission Planner');
{
  const src = fs.readFileSync(path.join(ROOT, 'frontend', 'tests', 'fixtures', 'ex_wayoint_v2.waypoints'), 'utf8');
  const items = readWaypointsFile(src);
  const out = writeWaypointsFile(items);
  T('.waypoints เขียนกลับได้ตรงทุกตัวอักษร', src.replace(/\r\n/g, '\n').trimEnd() === out.trimEnd());

  const mSrc = fs.readFileSync(path.join(ROOT, 'frontend', 'tests', 'fixtures', 'ex_wayoint.mission'), 'utf8').replace(/\r\n/g, '\n').trimEnd();
  const mOut = writeMissionFile(readMissionFile(mSrc)).trimEnd();
  const A = mSrc.split('\n');
  const B = mOut.split('\n');
  let diff = 0;
  for (let i = 0; i < A.length; i += 1) if (A[i] !== B[i]) diff += 1;
  T('.mission จำนวนบรรทัดเท่ากัน', A.length === B.length, `${A.length} vs ${B.length}`);
  T('.mission ต่างไม่เกิน 2 บรรทัด', diff <= 2, `diff=${diff}`);

  const mpPts = itemsToPoints(items);
  const dr = denseRuns(mpPts, THR);
  T('ภารกิจ MP ไม่มีจุดถี่เรียงติดกัน', dr.runs === 0, JSON.stringify(dr));
  console.log(`  อ้างอิง Mission Planner: ${mpPts.length} จุด | denseRuns=${dr.runs} | longest=${dr.longest}`);
}

// ------------------------------------------------------------------ 2
console.log('\n[2] เส้นทาง: ความหนาแน่น / สิ่งกีดขวาง / ขอบเขต');
console.log('  แปลง obs |  จุด gen -> send | runs longest | ทะลุสิ่งกีดขวาง | ออกนอกพื้นที่ | เบี่ยงสูงสุด');
console.log(`  ${'-'.repeat(100)}`);
files.forEach((f, i) => {
  const d = JSON.parse(fs.readFileSync(path.join(MISSION_DIR, f), 'utf8'));
  if (!d.savedPolygon || d.savedPolygon.length < 3) return;
  const obs = (d.obstacles || []).filter((o) => o.length >= 3);

  const g = generatePath({
    savedLine: [], savedPolygon: d.savedPolygon, obstacles: obs,
    sweepSpacing: 2, sweepAngle: 0, sweepDirection: 'horizontal', sweepStartH: 'top', sweepStartV: 'left',
  });
  if (g.waypoints.length < 3) return;

  const keepOut = buildKeepOut(obs, 0.3);
  const s = simplifyPath(g.waypoints, { ...OPTS, keepOut });
  const v = violations(s.points, d.savedPolygon, obs);
  const dr = denseRuns(s.points, THR);

  const obsTxt = v.obs === 0 ? '     ไม่มี     ' : `${String(v.obs).padStart(4)} (${v.obsDepth.toFixed(2)}m)`;
  const outTxt = v.out === 0 ? '    ไม่มี    ' : `${String(v.out).padStart(3)} (${v.outDepth.toFixed(2)}m)`;
  console.log(
    `  m${i}    ${String(obs.length).padStart(2)} | ${String(g.waypoints.length).padStart(5)} -> ${String(s.points.length).padStart(4)}   |` +
    ` ${String(dr.runs).padStart(4)} ${String(dr.longest).padStart(6)}   | ${obsTxt} | ${outTxt} | ${s.maxError.toFixed(2)}m`
  );

  T(`m${i} ไม่ทะลุเข้าสิ่งกีดขวาง`, v.obs === 0, `hits=${v.obs} depth=${v.obsDepth.toFixed(3)}`);
  T(`m${i} ไม่ออกนอกพื้นที่เกิน 30 ซม.`, v.outDepth < 0.3, `depth=${v.outDepth.toFixed(3)}`);
  /**
   * ลดจุดต้องไม่ทำให้จุดเพิ่ม และต้องลดได้จริงเมื่อมีอะไรให้ลด
   *
   * แปลงเล็ก ๆ (เช่นลานจอดรถ 52 จุด) ทุกจุดเป็นหัวมุมของแถวอยู่แล้ว
   * ตัวลดจุดจึงตัดอะไรไม่ได้เลยอย่างถูกต้อง — บังคับว่าต้องลดเสมอคือเกณฑ์ผิด
   */
  T(`m${i} ลดจุดแล้วไม่เพิ่มจุด`, s.points.length <= g.waypoints.length,
    `${g.waypoints.length} -> ${s.points.length}`);
  if (g.waypoints.length > 200) {
    T(`m${i} เส้นทางจุดเยอะ ต้องลดจุดได้จริง`, s.points.length < g.waypoints.length,
      `${g.waypoints.length} -> ${s.points.length}`);
  }
  T(
    `m${i} ความยาวเส้นทางไม่เพี้ยนเกิน 5%`,
    Math.abs(pathLengthM(s.points) - pathLengthM(g.waypoints)) / pathLengthM(g.waypoints) < 0.05
  );
  T(`m${i} จุดถี่ติดกันไม่เกิน 8 ขา`, dr.longest <= 8, `longest=${dr.longest}`);
  T(`m${i} เส้นทางเบี่ยงไม่เกิน 1.5 ม.`, s.maxError < 1.5, `maxError=${s.maxError.toFixed(2)}`);
});

// ------------------------------------------------------------------ 3
console.log('\n[3] Export / Import ครบวงจร');
const eqPts = (a, b) =>
  a.length === b.length && a.every((p, k) => Math.abs(p[0] - b[k][0]) < 1e-7 && Math.abs(p[1] - b[k][1]) < 1e-7);

files.forEach((f, i) => {
  const d = JSON.parse(fs.readFileSync(path.join(MISSION_DIR, f), 'utf8'));
  const w = d.generatedWaypoints || [];
  if (w.length < 3) return;
  const s = simplifyPath(w, OPTS);
  const items = buildMissionItems(s.points, { home: [18.83, 98.96], homeAlt: 327.92, defaultAlt: 1.0, rtlAtEnd: true });

  T(`m${i} .waypoints round-trip`, eqPts(s.points, itemsToPoints(readWaypointsFile(writeWaypointsFile(items)))));
  T(`m${i} .mission round-trip`, eqPts(s.points, itemsToPoints(readMissionFile(writeMissionFile(items)))));
  T(`m${i} auto-detect .mission`, eqPts(s.points, itemsToPoints(parseMissionText('a.mission', writeMissionFile(items)))));
  T(`m${i} auto-detect .waypoints`, eqPts(s.points, itemsToPoints(parseMissionText('a.waypoints', writeWaypointsFile(items)))));
  T(`m${i} HOME = frame 0 / cmd 16 / current 1`, items[0].frame === 0 && items[0].command === 16 && items[0].current === 1);
  T(`m${i} waypoint = frame 3`, items[1].frame === 3);
  T(`m${i} RTL ปิดท้ายภารกิจ`, items[items.length - 1].command === 20);
  T(`m${i} seq เรียงต่อเนื่องถูกต้อง`, items.every((it, k) => it.seq === k));
});

// ------------------------------------------------------------------ 4
console.log('\n[4] กรณีขอบ');
T('เส้นทางว่าง', simplifyPath([], OPTS).points.length === 0);
T('จุดเดียว', simplifyPath([[18, 98]], OPTS).points.length === 1);
T('สองจุด', simplifyPath([[18, 98], [18.001, 98]], OPTS).points.length === 2);
T('จุดซ้ำกันทั้งหมด', simplifyPath([[18, 98], [18, 98], [18, 98]], OPTS).points.length >= 2);
T('generatePath ไม่มีข้อมูล', generatePath({ savedLine: [], savedPolygon: [], obstacles: [] }).waypoints.length === 0);
T('generatePath polygon ไม่ครบ 3 จุด', generatePath({ savedLine: [], savedPolygon: [[18, 98], [18.0001, 98]], obstacles: [] }).waypoints.length === 0);
T('buildKeepOut รับ obstacle เสียได้', buildKeepOut([[], [[18, 98]], null], 0.3).length === 0);
T('auditPath เส้นทางสั้นมาก', auditPath([[18, 98]], { wpRadius: WP_RADIUS }).length === 0);

{
  const items = buildMissionItems([], { home: [18, 98], homeAlt: 0, defaultAlt: 0, rtlAtEnd: false });
  T('ภารกิจว่าง = มีแค่ HOME', items.length === 1 && items[0].command === 16);
  T('เขียน .waypoints ภารกิจว่างได้', writeWaypointsFile(items).startsWith('QGC WPL 110'));
  T('เขียน .mission ภารกิจว่างได้', JSON.parse(writeMissionFile(items)).mission.items.length === 0);
}
T('อ่านไฟล์ผิดรูปแบบต้อง throw', (() => { try { readWaypointsFile('xxx'); return false; } catch (e) { return true; } })());
T('อ่าน .mission เสียต้อง throw', (() => { try { readMissionFile('{}'); return false; } catch (e) { return true; } })());


// ==========================================================================
// โหมด "ลากเส้นทาง" — ต้องได้เส้นทางใช้งานได้ หรือบอกสาเหตุถ้าไม่ได้
//
// ผู้ใช้รายงาน: ลากเส้นตรงเส้นเดียวแล้วได้ "1 จุด / 0 เมตร / 0 นาที"
// โดยไม่มีอะไรบอกว่าเกิดอะไรขึ้น
// สาเหตุ: มีขอบเขตพื้นที่บันทึกค้างไว้ และเส้นที่วาดอยู่นอกขอบเขตนั้น
//         ทุกจุดจึงถูกดึงมาชิดขอบจุดเดียวกันแล้วถูกตัดซ้ำทิ้งจนเหลือจุดเดียว
// ==========================================================================
console.log('\n[เส้นทางโหมดลากเส้น]');
{
  const A = [18.8112297, 98.9553412];
  const B = [18.8117297, 98.9558412];
  const inPoly = [[18.810, 98.954], [18.813, 98.954], [18.813, 98.957], [18.810, 98.957]];
  const farPoly = [[18.700, 98.854], [18.703, 98.854], [18.703, 98.857], [18.700, 98.857]];

  const plain = generatePath({ savedLine: [A, B], savedPolygon: [], obstacles: [] });
  T('เส้นตรงธรรมดาได้ 2 จุด', plain.waypoints.length === 2, `${plain.waypoints.length}`);
  T('คิดระยะทางได้', plain.distance > 70 && plain.distance < 85, `${plain.distance.toFixed(1)}`);
  T('ไม่มีคำเตือนเมื่อทุกอย่างปกติ', (plain.warnings || []).length === 0,
    JSON.stringify(plain.warnings));

  const inside = generatePath({ savedLine: [A, B], savedPolygon: inPoly, obstacles: [] });
  T('เส้นอยู่ในขอบเขต ได้ 2 จุดเหมือนกัน', inside.waypoints.length === 2);
  T('เส้นอยู่ในขอบเขต ไม่มีคำเตือน', (inside.warnings || []).length === 0);

  const outside = generatePath({ savedLine: [A, B], savedPolygon: farPoly, obstacles: [] });
  T('เส้นนอกขอบเขตยังยุบเหลือจุดเดียว (พฤติกรรมเดิม)', outside.waypoints.length < 2);
  T('แต่ต้องมีคำเตือนบอกสาเหตุ', (outside.warnings || []).length > 0);
  T('คำเตือนพูดถึงขอบเขตพื้นที่',
    (outside.warnings || []).some((w) => w.includes('ขอบเขตพื้นที่')),
    JSON.stringify(outside.warnings));

  const dup = generatePath({ savedLine: [A, A], savedPolygon: [], obstacles: [] });
  T('คลิกซ้ำที่เดิมมีคำเตือน', (dup.warnings || []).length > 0);
  T('คำเตือนบอกว่าเส้นสั้นเกินไป',
    (dup.warnings || []).some((w) => w.includes('สั้นเกินไป')), JSON.stringify(dup.warnings));

  const one = generatePath({ savedLine: [A], savedPolygon: [], obstacles: [] });
  T('เส้นจุดเดียวได้ 0 จุด', one.waypoints.length === 0);
  T('เส้นจุดเดียวมีคำเตือนบอกให้เพิ่มจุด',
    (one.warnings || []).some((w) => w.includes('2 จุด')), JSON.stringify(one.warnings));

  const none = generatePath({ savedLine: [], savedPolygon: [], obstacles: [] });
  T('ไม่ได้วาดอะไรเลยก็มีคำเตือน', (none.warnings || []).length > 0);

  const multi = generatePath({
    savedLine: [A, B, [18.8122, 98.9563], [18.8127, 98.9568]],
    savedPolygon: [], obstacles: [],
  });
  T('เส้นหลายช่วงได้ครบทุกจุด', multi.waypoints.length === 4, `${multi.waypoints.length}`);
  T('เส้นหลายช่วงคิดระยะรวมถูก', multi.distance > 200, `${multi.distance.toFixed(1)}`);
}

console.log(`\n${'='.repeat(74)}`);
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('='.repeat(74));
process.exit(fail ? 1 : 0);
