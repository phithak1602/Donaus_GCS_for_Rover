// ==========================================================================
// สุ่มแปลง + สิ่งกีดขวาง แล้วตรวจ "ทุกแบบแผนเส้นทาง" ว่ายังปลอดภัยเสมอ
//
// รันด้วย:  npm run test:fuzzroutes  [จำนวนรอบ]
//
// ต่างจาก tests/fuzz.mjs อย่างไร
// -----------------------------
// ชุดนั้นสุ่มทดสอบ generatePath (ปุ่มคำนวณ) อย่างเดียว
// ชุดนี้สุ่มทดสอบแผงแบบแผนเส้นทางทั้งหมด ซึ่งเป็นคนละตัวสร้างกันคนละตัว
// และเป็นตัวที่ผู้ใช้กดใช้งานจริงเวลาอยากลดจุดหยุดหมุน
//
// สิ่งที่ต้องเป็นจริงทุกรอบ ไม่ว่าแปลงจะเบี้ยวแค่ไหน
//   A. ไม่ล่ม ไม่ค้าง ไม่คืนพิกัดเสีย (NaN / เกินขอบเขตโลก)
//   B. แบบที่โฆษณาว่าหลบก้อนได้ ต้องหลบได้จริง (ตัดผ่าน 0 ช่วง)
//   C. ไม่หลุดออกนอกแปลงเกินกว่าที่ตัวคุมกรอบอนุญาต เว้นแต่ก้อนคร่อมขอบ
//   D. ลดจุดแล้วส่งขึ้นรถได้ — รายการที่ได้ต้องถูกแบบ Mission Planner
//   E. ทางเชื่อมทุกเส้นต้องไม่ลากทะลุก้อน (เคยพลาดเพราะส่งพิกัดสลับลำดับ)
// ==========================================================================
import * as turf from '@turf/turf';

import { ROUTE_PATTERNS, buildRoute } from '../src/lib/routePatterns.js';
import {
  simplifyPath, buildKeepOut, countObstacleCrossings, boundaryEscape,
} from '../src/lib/simplify.js';
import { buildMissionItems } from '../src/lib/missionFormat.js';
import { trainGeometry } from '../src/lib/trailer.js';
import { MP_DEFAULTS, MAV_CMD } from '../src/config.js';

const ROUNDS = Number(process.argv[2]) || 18;
const WP_RADIUS = MP_DEFAULTS.fallbackWpRadius;
const CLEARANCE = MP_DEFAULTS.obstacleClearance;

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; } else { fail += 1; console.log(`  ล้มเหลว  ${name}${extra ? ` — ${extra}` : ''}`); }
};

/** ตัวสุ่มที่ทำซ้ำได้ — ต้องบอกได้ว่าเมล็ดไหนพัง ไม่งั้นตามแก้ไม่ได้ */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const LAT0 = 18.81;
const LNG0 = 98.955;
const M_LAT = 1 / 111320;
const mLng = (lat) => 1 / (111320 * Math.cos((lat * Math.PI) / 180));
const at = (x, y) => [LAT0 + y * M_LAT, LNG0 + x * mLng(LAT0)];

/** แปลงสุ่ม: สี่เหลี่ยม/ตัวแอล/หลายเหลี่ยมเบี้ยว */
function randomField(r) {
  const w = 30 + r() * 90;
  const h = 25 + r() * 70;
  const kind = Math.floor(r() * 3);
  let poly;
  if (kind === 0) {
    poly = [at(0, 0), at(w, 0), at(w, h), at(0, h)];
  } else if (kind === 1) {
    const cx = w * (0.4 + r() * 0.3);
    const cy = h * (0.4 + r() * 0.3);
    poly = [at(0, 0), at(w, 0), at(w, cy), at(cx, cy), at(cx, h), at(0, h)];
  } else {
    const n = 5 + Math.floor(r() * 4);
    poly = [];
    for (let i = 0; i < n; i += 1) {
      const a = (i / n) * Math.PI * 2;
      const rad = (Math.min(w, h) / 2) * (0.6 + r() * 0.5);
      poly.push(at(w / 2 + Math.cos(a) * rad, h / 2 + Math.sin(a) * rad));
    }
  }

  // ก้อนที่วางไว้ "ใน" แปลงเท่านั้น เพื่อให้ข้อ C ตรวจได้อย่างเป็นธรรม
  // (ก้อนคร่อมขอบทำให้ไม่มีทางเชื่อมที่อยู่ในแปลงจริง ๆ ซึ่งเป็นคนละเรื่อง)
  const ring = poly.map((p) => [p[1], p[0]]);
  ring.push(ring[0]);
  let shrunk = null;
  try {
    const b = turf.buffer(turf.polygon([ring]), -4, { units: 'meters' });
    if (b && b.geometry && b.geometry.type === 'Polygon') shrunk = b;
  } catch (e) { shrunk = null; }

  const obstacles = [];
  const want = Math.floor(r() * 3);
  for (let k = 0; k < want && shrunk; k += 1) {
    for (let tries = 0; tries < 20; tries += 1) {
      const ox = r() * w;
      const oy = r() * h;
      const os = 2 + r() * 5;
      const box = [at(ox, oy), at(ox + os, oy), at(ox + os, oy + os), at(ox, oy + os)];
      const bring = box.map((p) => [p[1], p[0]]);
      bring.push(bring[0]);
      const inside = bring.every((c) => {
        try { return turf.booleanPointInPolygon(turf.point(c), shrunk); } catch (e) { return false; }
      });
      if (inside) { obstacles.push(box); break; }
    }
  }
  return { poly, obstacles, w, h };
}

const geo = trainGeometry();

console.log('='.repeat(74));
console.log(`  สุ่มทดสอบแบบแผนเส้นทาง ${ROUNDS} รอบ x ${ROUTE_PATTERNS.length} แบบ`);
console.log('='.repeat(74));

let built = 0;
let empty = 0;
const crossBy = new Map();
const escBy = new Map();

for (let round = 0; round < ROUNDS; round += 1) {
  const seed = 1000 + round * 7919;
  const r = rng(seed);
  const { poly, obstacles } = randomField(r);
  const spacing = 1.5 + r() * 2.5;
  const strict = buildKeepOut(obstacles, 0);
  const keepOut = buildKeepOut(obstacles, CLEARANCE);

  const ctx = {
    savedPolygon: poly,
    obstacles,
    spacing,
    angle: Math.floor(r() * 4) * 15,
    direction: r() < 0.5 ? 'horizontal' : 'vertical',
    startH: 'top',
    startV: 'left',
    clearance: CLEARANCE,
    radius: geo.recommendedRadius,
    wpRadius: WP_RADIUS,
    pivotAngleDeg: 60,
    pageRadius: 1.0,
    pageMinRadius: 0.5,
    geo,
    nav: { wpRadius: WP_RADIUS, pivotAngleDeg: 60 },
    repairPivots: true,
  };

  for (const p of ROUTE_PATTERNS) {
    const tag = `เมล็ด ${seed}/${p.short}`;
    let res;
    const t0 = Date.now();
    try {
      res = buildRoute(p.id, ctx);
    } catch (e) {
      ok(`${tag} — ไม่ล่ม`, false, e.message);
      continue;
    }
    const ms = Date.now() - t0;
    ok(`${tag} — ไม่ค้างเกิน 60 วินาที`, ms < 60000, `${(ms / 1000).toFixed(1)} วิ`);

    const w = (res && res.waypoints) || [];
    if (w.length < 4) {
      // สร้างไม่ได้ก็ได้ แต่ต้องบอกเหตุผล ไม่ใช่เงียบ
      ok(`${tag} — สร้างไม่ได้ต้องมีเหตุผลกำกับ`, (res.warnings || []).length > 0);
      empty += 1;
      continue;
    }
    built += 1;

    ok(`${tag} — ไม่มีพิกัดเสีย`,
      w.every((q) => Number.isFinite(q[0]) && Number.isFinite(q[1])
        && Math.abs(q[0]) <= 90 && Math.abs(q[1]) <= 180));

    // ---- ลดจุดแล้วส่งขึ้นรถ ----
    let up;
    try {
      up = simplifyPath(w, {
        tolerance: MP_DEFAULTS.simplifyTolerance,
        minLegLength: MP_DEFAULTS.minLegLength,
        keepOut,
        roundCorners: false,
        maxTurnDeg: 60,
        minWaypointGap: WP_RADIUS,
        curveKeepDeg: 12,
      }).points;
    } catch (e) {
      ok(`${tag} — ลดจุดไม่ล่ม`, false, e.message);
      continue;
    }
    ok(`${tag} — ลดจุดแล้วยังมีจุดพอ`, up.length >= 2, `${up.length} จุด`);

    const items = buildMissionItems(up, { home: up[0], defaultAlt: 1, rtlAtEnd: false });
    ok(`${tag} — รายการภารกิจถูกโครงสร้าง`,
      items.length === up.length + 1
      && items.every((it, i) => it.seq === i)
      && items[0].current === 1
      && items.slice(1).every((it) => it.command === MAV_CMD.NAV_WAYPOINT
        && Number.isFinite(it.lat) && Number.isFinite(it.lng)));

    // ---- ความปลอดภัย ----
    const cross = countObstacleCrossings(up, strict).count;
    if (cross > 0) crossBy.set(p.short, (crossBy.get(p.short) || 0) + 1);
    const esc = boundaryEscape(up, poly, 0.3);
    if (esc.maxM > 1.0) escBy.set(p.short, (escBy.get(p.short) || 0) + 1);

    /**
     * แบบที่ "โฆษณาว่าหลบก้อนได้" ต้องหลบได้จริง
     *
     * แบบรถไถ/ไถวนซ้าย/สปริง ประกาศไว้ชัดว่าใช้กับพื้นที่โล่ง จึงไม่เข้าเกณฑ์นี้
     * (การ์ดมีป้ายแดงบอกจำนวนช่วงที่ตัดผ่านแล้ว)
     */
    const OPEN_FIELD_ONLY = new Set(['plow', 'plowin', 'spring']);
    if (!OPEN_FIELD_ONLY.has(p.id) && obstacles.length > 0) {
      ok(`${tag} — ไม่ตัดผ่านสิ่งกีดขวาง`, cross === 0, `${cross} ช่วง`);
    }

    /**
     * ก้อนอยู่ในแปลงทั้งหมด (สุ่มมาแบบนั้น) จึงต้องมีทางเชื่อมที่อยู่ในแปลงเสมอ
     * หลุดเกิน 1 เมตรแปลว่าทางอ้อมไม่ได้ถูกคุมกรอบ
     */
    ok(`${tag} — ไม่หลุดออกนอกแปลงเกิน 1 ม.`, esc.maxM <= 1.0,
      `ไกลสุด ${esc.maxM.toFixed(2)} ม. (${esc.count} จุด)`);
  }
}

console.log('');
console.log(`สร้างสำเร็จ ${built} ชุด · สร้างไม่ได้ ${empty} ชุด`);
if (crossBy.size) {
  console.log('แบบที่ยังตัดผ่านก้อนบ้าง (นับเป็นจำนวนแปลง):');
  [...crossBy].forEach(([k, v]) => console.log(`   ${k} ${v} แปลง`));
}
if (escBy.size) {
  console.log('แบบที่หลุดนอกแปลงเกิน 1 ม. (นับเป็นจำนวนแปลง):');
  [...escBy].forEach(([k, v]) => console.log(`   ${k} ${v} แปลง`));
}
console.log('');
console.log('='.repeat(74));
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('='.repeat(74));
process.exit(fail > 0 ? 1 : 0);
