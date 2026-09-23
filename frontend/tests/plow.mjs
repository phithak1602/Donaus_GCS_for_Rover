// ==========================================
// รูปแบบแบบรถไถ — "วนกลางแปลงออก" และ "วนซ้ายเข้ากลาง"
// ==========================================
//
// สิ่งที่ผู้ใช้สั่งไว้
// ----------------
// แบบ "วนกลางแปลงออก" (plow)
//   · เริ่มวิ่งตัดกึ่งกลางแปลงเป็นเส้นตรงก่อน
//   · สุดแปลงแล้วเลี้ยวไปทางเดียวกันเป็นวงกว้าง กลับมาไถขนานรอยเดิม
//
// แบบ "วนซ้ายเข้ากลาง" (plowin) — ไถกลบร่องกลาง
//   · เริ่มจากขอบนอกสุด วนซ้ายรอบแปลง บีบวงแคบเข้าหากลางแปลงเรื่อย ๆ
//
// ทั้งสองแบบ
//   · ไม่สนสิ่งกีดขวางเลย เหมาะกับพื้นที่โล่ง
//   · เพิ่มรูปแบบใหม่เท่านั้น ห้ามกระทบของเดิม
//
// ตัวชี้วัดหลักคือ "เลี้ยวไปทางเดียวกันตลอด" ซึ่งวัดจากผลรวมของมุมเลี้ยว
// แบบมีเครื่องหมาย  แถวขนานธรรมดาสลับซ้ายขวา ผลรวมจึงหักล้างกันเหลือใกล้ศูนย์
// แบบรถไถเลี้ยวทางเดียว ผลรวมจึงเกือบเท่ากับผลรวมแบบไม่คิดเครื่องหมาย

import * as turf from '@turf/turf';

import { ROUTE_PATTERNS, buildRoute } from '../src/lib/routePatterns.js';
import { simplifyPath, buildKeepOut } from '../src/lib/simplify.js';
import { makeLocalFrame, bearingDeg, angleDiff } from '../src/lib/geo.js';
import { trainGeometry, checkTrainCollisions } from '../src/lib/trailer.js';
import { MP_DEFAULTS } from '../src/config.js';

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

/** มุมเลี้ยวรวมแบบคิดเครื่องหมาย เทียบกับแบบไม่คิดเครื่องหมาย */
function turning(P) {
  let net = 0;
  let abs = 0;
  let sharp = 0;
  for (let i = 1; i < P.length - 1; i += 1) {
    const t = angleDiff(bearingDeg(P[i - 1], P[i]), bearingDeg(P[i], P[i + 1]));
    net += t;
    abs += Math.abs(t);
    if (Math.abs(t) > 60) sharp += 1;
  }
  return { net, abs, sharp, oneWay: abs > 0 ? Math.abs(net) / abs : 0 };
}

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
console.log('  รูปแบบแบบรถไถ — วนกลางแปลงออก · วนซ้ายเข้ากลาง');
console.log('==========================================================');

const FIELDS = [
  ['สี่เหลี่ยม 110x70', rect(0, 0, 110, 70)],
  ['จัตุรัส 80x80', rect(0, 0, 80, 80)],
  ['ยาวเรียว 150x30', rect(0, 0, 150, 30)],
];

// ===========================================================================
head('1. เลี้ยวไปทางเดียวกันตลอด — หัวใจของแบบนี้');
// ===========================================================================
{
  /**
   * แถวขนานธรรมดากลับตัวสลับซ้ายขวา ผลรวมมุมเลี้ยวจึงหักล้างกันเหลือใกล้ศูนย์
   * แบบรถไถเลี้ยวทางเดียว ผลรวมจึงเกือบเท่ากับผลรวมแบบไม่คิดเครื่องหมาย
   */
  FIELDS.forEach(([nm, poly]) => {
    const p = buildRoute('plow', ctxFor(poly));
    const r = buildRoute('rows', ctxFor(poly));
    const tp = turning(p.waypoints);
    const tr = turning(r.waypoints);
    console.log(`     ${nm.padEnd(18)} รถไถ ${(tp.oneWay * 100).toFixed(0)}% ทางเดียว`
      + ` · แถวขนาน ${(tr.oneWay * 100).toFixed(0)}%`
      + ` · เลี้ยวทางเดียว ${p.rightTurns}/${p.loops} จุด`);
    ok(`${nm} — เลี้ยวไปทางเดียวกันอย่างน้อย 85%`, tp.oneWay >= 0.85,
      `${(tp.oneWay * 100).toFixed(0)}%`);
    ok(`${nm} — ทุกจุดกลับตัวเลี้ยวทางเดียวกันหมด`,
      p.rightTurns === p.loops && p.loops > 0, `${p.rightTurns}/${p.loops}`);
    /**
     * แปลงยาวเรียวมีแถวน้อยและแถวยาวมาก แถวขนานเลยดูเป็นทางเดียวไปด้วย
     * (วัดได้ 52%) จึงเทียบเป็นสัดส่วนแทนการตั้งเพดานตายตัว
     */
    ok(`${nm} — ไปทางเดียวกันมากกว่าแถวขนานชัดเจน`, tp.oneWay > tr.oneWay * 1.5,
      `รถไถ ${(tp.oneWay * 100).toFixed(0)}% · แถวขนาน ${(tr.oneWay * 100).toFixed(0)}%`);
  });
}

// ===========================================================================
head('2. เริ่มจากกลางแปลง แล้วขยายออกสองข้าง');
// ===========================================================================
{
  /**
   * แถวแรกต้องอยู่กลางแปลง ไม่ใช่ริมขอบ — วัดจากระยะตั้งฉากของจุดเริ่ม
   * เทียบกับความกว้างของแปลงในแนวที่แถวเรียงตัว
   */
  FIELDS.forEach(([nm, poly]) => {
    const p = buildRoute('plow', ctxFor(poly));
    const xy = p.waypoints.map((q) => F.toXY(q));
    const ys = xy.map((q) => q[1]);
    const lo = Math.min(...ys);
    const hi = Math.max(...ys);
    const y0 = xy[0][1];
    const rel = (y0 - lo) / Math.max(1e-9, hi - lo);
    console.log(`     ${nm.padEnd(18)} เริ่มที่ ${(rel * 100).toFixed(0)}% ของความกว้างแปลง`);
    ok(`${nm} — เริ่มกลางแปลง ไม่ใช่ริมขอบ`, rel > 0.3 && rel < 0.7,
      `${(rel * 100).toFixed(0)}%`);
  });

  /**
   * และต้องขยายออกจากกลาง — ระยะห่างจากแนวกลางต้องโตขึ้นเรื่อย ๆ
   * ไม่ใช่กวาดจากข้างหนึ่งไปอีกข้างเหมือนแถวขนาน
   */
  const p = buildRoute('plow', ctxFor(rect(0, 0, 110, 70)));
  const xy = p.waypoints.map((q) => F.toXY(q));
  const mid = (Math.min(...xy.map((q) => q[1])) + Math.max(...xy.map((q) => q[1]))) / 2;
  const firstHalf = xy.slice(0, Math.floor(xy.length / 2));
  const lastHalf = xy.slice(Math.floor(xy.length / 2));
  const spread = (a) => a.reduce((s, q) => s + Math.abs(q[1] - mid), 0) / a.length;
  console.log(`     ครึ่งแรกห่างแนวกลางเฉลี่ย ${spread(firstHalf).toFixed(1)} ม.`
    + ` · ครึ่งหลัง ${spread(lastHalf).toFixed(1)} ม.`);
  ok('ยิ่งไถยิ่งขยายออกจากแนวกลาง', spread(lastHalf) > spread(firstHalf) * 1.5,
    `${spread(firstHalf).toFixed(1)} -> ${spread(lastHalf).toFixed(1)} ม.`);
}

// ===========================================================================
head('3. พื้นที่โล่ง — ต้องไม่มีจุดหยุดหมุนและพ่วงไม่พับเลย');
// ===========================================================================
{
  FIELDS.forEach(([nm, poly]) => {
    const p = buildRoute('plow', ctxFor(poly));
    const P = asFlown(p.waypoints, []);
    const t = turning(P);
    const c = checkTrainCollisions(P, geo, { obstacles: [], step: 0.5 });
    console.log(`     ${nm.padEnd(18)} หยุดหมุน ${t.sharp} จุด · พ่วงพับ ${(c.jackknifeSteps * 0.5).toFixed(0)} ม.`
      + ` · ยาว ${lenOf(p.waypoints).toFixed(0)} ม.`);
    ok(`${nm} — ไม่มีจุดหยุดหมุน`, t.sharp === 0, `${t.sharp} จุด`);
    ok(`${nm} — พ่วงไม่พับเลย`, c.jackknifeSteps === 0, `${c.jackknifeSteps} ช่วง`);
  });
}

// ===========================================================================
head('4. วงกลับห้ามหลุดออกนอกกรอบพื้นที่');
// ===========================================================================
{
  /**
   * แบบนี้ไม่สนก้อน แต่ยังต้องอยู่ในกรอบที่ผู้ใช้วาด
   * ยอมให้เลยได้ระดับเซนติเมตรเพราะปลายแถวถูกสแนปให้อยู่บนขอบพอดี
   */
  [...FIELDS, ['มีก้อนแต่ไม่สน', rect(0, 0, 100, 70)]].forEach(([nm, poly], i) => {
    const obs = i === FIELDS.length ? [blob(50, 35, 10)] : [];
    const p = buildRoute('plow', ctxFor(poly, obs));
    const w = outside(p.waypoints, poly);
    ok(`${nm} — ไม่หลุดออกนอกกรอบ`, w <= 0.6, `ไกลสุด ${w.toFixed(2)} ม.`);
  });
}

// ===========================================================================
head('5. ไม่สนสิ่งกีดขวาง แต่ต้องเตือนให้ชัด');
// ===========================================================================
{
  /**
   * ผู้ใช้สั่งไว้ว่าแบบนี้ "ไม่สนสิ่งกีดขวางเลย" ซึ่งแปลว่าเส้นทางจะวิ่งทับก้อน
   * ของแบบนี้จึงต้องบอกผู้ใช้ตรง ๆ ไม่ใช่ปล่อยให้ไปเจอเอาหน้างาน
   */
  const poly = rect(0, 0, 100, 70);
  const obs = [blob(50, 35, 10), blob(20, 20, 6)];
  const p = buildRoute('plow', ctxFor(poly, obs));
  const w = (p.warnings || []).join(' | ');
  console.log(`     ${w.slice(0, 150)}`);
  ok('เตือนว่าไม่หลบสิ่งกีดขวาง', /ไม่หลบสิ่งกีดขวาง/.test(w), w.slice(0, 80));
  ok('บอกจำนวนก้อนที่จะวิ่งทับ', /2 ก้อน/.test(w), w.slice(0, 80));
  ok('บอกว่าให้เลือกแบบอื่นถ้าต้องหลบ', /เลือกแบบอื่น/.test(w), w.slice(0, 80));

  /**
   * และแนวแถวต้องตรงทะลุจริง ๆ ไม่ใช่แอบอ้อมก้อนให้
   * ถ้าอ้อมให้ จำนวนจุดกับความยาวจะต่างจากตอนไม่มีก้อนอย่างชัดเจน
   */
  const clean = buildRoute('plow', ctxFor(poly, []));
  ok('มีก้อนหรือไม่มี ก็ได้เส้นทางเดียวกันเป๊ะ',
    Math.abs(lenOf(p.waypoints) - lenOf(clean.waypoints)) < 0.5
    && p.waypoints.length === clean.waypoints.length,
    `${lenOf(p.waypoints).toFixed(1)} เทียบกับ ${lenOf(clean.waypoints).toFixed(1)} ม.`);
}

// ===========================================================================
head('6. เก็บพื้นที่ได้ทั่วถึง');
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
  const pct = cover(buildRoute('plow', ctxFor(rect(0, 0, 110, 70))).waypoints, 110, 70);
  console.log(`     สี่เหลี่ยม 110x70 พาดผ่าน ${pct.toFixed(0)}% ของแปลง`);
  ok('เก็บได้ทั่วอย่างน้อย 85%', pct >= 85, `${pct.toFixed(0)}%`);
}

// ===========================================================================
head('7. ไม่กระทบรูปแบบอื่นเลย');
// ===========================================================================
{
  /**
   * ผู้ใช้ขอให้ "เพิ่มรูปแบบใหม่" เท่านั้น รูปแบบเดิมต้องได้ผลเท่าเดิมทุกอย่าง
   * ตัวเลขด้านล่างวัดไว้ก่อนเพิ่มแบบรถไถ
   */
  const poly = rect(0, 0, 110, 70);
  const before = { rows: 4467, skiprow: 4372, spiral: 3605, loopturn: 4008 };
  Object.entries(before).forEach(([id, want]) => {
    const got = lenOf(buildRoute(id, ctxFor(poly)).waypoints);
    ok(`รูปแบบ ${id} ยาวเท่าเดิม`, Math.abs(got - want) < 2,
      `${want} -> ${got.toFixed(0)} ม.`);
  });
  ok('มีรูปแบบ plow อยู่ในรายการ และ id ไม่ซ้ำใคร',
    ROUTE_PATTERNS.filter((p) => p.id === 'plow').length === 1);
  ok('ทุกรูปแบบยังมีชื่อ คำอธิบาย และบอกว่าเหมาะกับอะไรครบ',
    ROUTE_PATTERNS.every((p) => p.name && p.short && p.blurb && p.good && p.build));
}

// ===========================================================================
head('8. กรณีผิดปกติต้องไม่ระเบิด');
// ===========================================================================
{
  const safe = (name, ctx) => {
    let r;
    try { r = buildRoute('plow', ctx); } catch (e) { r = null; }
    ok(name, !!r && Array.isArray(r.waypoints)
      && r.waypoints.every((q) => Number.isFinite(q[0]) && Number.isFinite(q[1])));
  };
  safe('ขอบเขตไม่ครบ', ctxFor([at(0, 0), at(10, 0)]));
  safe('แปลงเล็กจนวางแถวไม่ได้', ctxFor(rect(0, 0, 3, 3)));
  safe('แปลงแคบมาก', ctxFor(rect(0, 0, 90, 4)));
  safe('รัศมีเป็นศูนย์', ctxFor(rect(0, 0, 60, 40), [], { radius: 0 }));
  safe('ระยะห่างเส้นใหญ่กว่าแปลง', ctxFor(rect(0, 0, 30, 20), [], { spacing: 50 }));
  safe('กวาดเอียง 37 องศา', ctxFor(rect(0, 0, 90, 60), [], { angle: 37 }));

  const tilt = buildRoute('plow', ctxFor(rect(0, 0, 90, 60), [], { angle: 37 }));
  const t = turning(tilt.waypoints);
  console.log(`     เอียง 37°: เลี้ยวทางเดียว ${(t.oneWay * 100).toFixed(0)}%`
    + ` · หยุดหมุน ${t.sharp} จุด`);
  ok('กวาดเอียงก็ยังเลี้ยวไปทางเดียวกัน', t.oneWay >= 0.9,
    `${(t.oneWay * 100).toFixed(0)}%`);
}
// ===========================================================================
head('9. ไถวนซ้ายเข้ากลาง — เลี้ยวซ้ายทางเดียว ไม่มีการกลับตัวเลย');
// ===========================================================================
{
  /**
   * ผลรวมมุมเลี้ยวติดลบ = ทวนเข็มนาฬิกา = เลี้ยวซ้าย
   * (ตรวจกับสี่เหลี่ยมที่เดินทวนเข็มแล้ว ได้ −270° ตามคาด)
   *
   * และต้องได้ซ้ายเหมือนกันไม่ว่าผู้ใช้จะวาดกรอบพื้นที่ตามเข็มหรือทวนเข็ม
   * ซึ่งเป็นเหตุที่ต้องบังคับทิศของวงเอง ไม่ปล่อยตามลำดับจุดที่วาดมา
   */
  const CCW = rect(0, 0, 110, 70);
  const CW = [at(0, 0), at(0, 70), at(110, 70), at(110, 0)];
  [['วาดทวนเข็ม', CCW], ['วาดตามเข็ม', CW], ['จัตุรัส 80x80', rect(0, 0, 80, 80)]]
    .forEach(([nm, poly]) => {
      const r = buildRoute('plowin', ctxFor(poly));
      const t = turning(r.waypoints);
      console.log(`     ${nm.padEnd(16)} ${t.net < 0 ? 'ซ้าย' : 'ขวา'}`
        + ` · ทางเดียว ${(t.oneWay * 100).toFixed(0)}% · วน ${r.laps} รอบ`
        + ` · ยาว ${lenOf(r.waypoints).toFixed(0)} ม.`);
      ok(`${nm} — เลี้ยวซ้าย`, t.net < 0, `ผลรวมมุมเลี้ยว ${t.net.toFixed(0)}°`);
      ok(`${nm} — เลี้ยวทางเดียวตลอด`, t.oneWay >= 0.95, `${(t.oneWay * 100).toFixed(0)}%`);
      ok(`${nm} — ไม่มีจุดหยุดหมุนเลย`, t.sharp === 0, `${t.sharp} จุด`);
    });

  /**
   * ไม่มีการกลับตัว 180° เลยสักจุด — นี่คือข้อดีหลักของท่านี้สำหรับรถพ่วง
   * มุมที่หักที่สุดต้องยังห่างจากการกลับตัวมาก
   */
  const r = buildRoute('plowin', ctxFor(CCW));
  const P = asFlown(r.waypoints, []);
  let mx = 0;
  for (let i = 1; i < P.length - 1; i += 1) {
    mx = Math.max(mx, Math.abs(angleDiff(bearingDeg(P[i - 1], P[i]), bearingDeg(P[i], P[i + 1]))));
  }
  const c = checkTrainCollisions(P, geo, { obstacles: [], step: 0.5 });
  console.log(`     มุมหักสูงสุด ${mx.toFixed(0)}° · พ่วงพับ ${(c.jackknifeSteps * 0.5).toFixed(0)} ม.`);
  ok('ไม่มีการกลับตัว 180°', mx < 100, `${mx.toFixed(0)}°`);
  ok('พ่วงไม่พับเลย', c.jackknifeSteps === 0, `${c.jackknifeSteps} ช่วง`);
}

// ===========================================================================
head('10. ไถวนซ้าย — เริ่มขอบนอก บีบเข้ากลาง และอยู่ในกรอบ');
// ===========================================================================
{
  /**
   * ทิศทางต้องเป็น "นอกเข้าใน" ซึ่งตรงข้ามกับแบบวนกลางแปลง
   * วัดจากระยะเฉลี่ยถึงจุดศูนย์กลางแปลง ครึ่งแรกต้องไกลกว่าครึ่งหลัง
   */
  const poly = rect(0, 0, 110, 70);
  const r = buildRoute('plowin', ctxFor(poly));
  const xy = r.waypoints.map((q) => F.toXY(q));
  const cx = (Math.min(...xy.map((q) => q[0])) + Math.max(...xy.map((q) => q[0]))) / 2;
  const cy = (Math.min(...xy.map((q) => q[1])) + Math.max(...xy.map((q) => q[1]))) / 2;
  const half = Math.floor(xy.length / 2);
  const meanR = (a) => a.reduce((s, q) => s + Math.hypot(q[0] - cx, q[1] - cy), 0) / a.length;
  const outer = meanR(xy.slice(0, half));
  const inner = meanR(xy.slice(half));
  console.log(`     ครึ่งแรกห่างจุดกลาง ${outer.toFixed(1)} ม. · ครึ่งหลัง ${inner.toFixed(1)} ม.`);
  ok('เริ่มขอบนอกแล้วบีบเข้ากลางจริง', inner < outer * 0.7,
    `${outer.toFixed(1)} -> ${inner.toFixed(1)} ม.`);

  /**
   * ตรงข้ามกับแบบวนกลางแปลง — เอามาเทียบกันไว้ให้เห็นชัดว่าคนละท่า
   */
  const p2 = buildRoute('plow', ctxFor(poly));
  const xy2 = p2.waypoints.map((q) => F.toXY(q));
  const h2 = Math.floor(xy2.length / 2);
  const o2 = meanR(xy2.slice(0, h2));
  const i2 = meanR(xy2.slice(h2));
  ok('แบบวนกลางแปลงไปคนละทิศกัน (ในออกนอก)', i2 > o2,
    `${o2.toFixed(1)} -> ${i2.toFixed(1)} ม.`);

  [['สี่เหลี่ยม', poly], ['จัตุรัส', rect(0, 0, 80, 80)], ['ตัวแอล',
    [at(0, 0), at(100, 0), at(100, 40), at(50, 40), at(50, 80), at(0, 80)]]]
    .forEach(([nm, pg]) => {
      const w = outside(buildRoute('plowin', ctxFor(pg)).waypoints, pg);
      ok(`${nm} — ไม่หลุดออกนอกกรอบ`, w <= 0.6, `ไกลสุด ${w.toFixed(2)} ม.`);
    });
}

// ===========================================================================
head('11. ไถวนซ้าย — ไม่สนสิ่งกีดขวาง และรายงานแกนกลางที่เก็บไม่ถึง');
// ===========================================================================
{
  const poly = rect(0, 0, 110, 70);
  const obs = [blob(55, 35, 10), blob(20, 20, 6)];
  const p = buildRoute('plowin', ctxFor(poly, obs));
  const clean = buildRoute('plowin', ctxFor(poly, []));
  const w = (p.warnings || []).join(' | ');
  console.log(`     ${w.slice(0, 190)}`);
  ok('เตือนว่าไม่หลบสิ่งกีดขวาง', /ไม่หลบสิ่งกีดขวาง/.test(w), w.slice(0, 80));
  ok('บอกจำนวนก้อนที่จะวิ่งทับ', /2 ก้อน/.test(w), w.slice(0, 80));
  ok('มีก้อนหรือไม่มี ก็ได้เส้นทางเดียวกันเป๊ะ',
    Math.abs(lenOf(p.waypoints) - lenOf(clean.waypoints)) < 0.5
    && p.waypoints.length === clean.waypoints.length,
    `${lenOf(p.waypoints).toFixed(1)} เทียบกับ ${lenOf(clean.waypoints).toFixed(1)} ม.`);

  /**
   * แกนกลางที่เล็กกว่าวงเลี้ยวของขบวนต้องถูกปล่อยไว้ ไม่ใช่ฝืนวนต่อจนพ่วงพับ
   * และต้องบอกผู้ใช้ว่าเหลือเท่าไร
   */
  ok('บอกจำนวนรอบที่วน', /วนซ้ายจากขอบเข้ากลาง \d+ รอบ/.test(w), w.slice(0, 120));
  ok('รายงานแกนกลางที่เก็บไม่ถึง', p.coreLeftM2 > 0 && /เหลือแกนกลาง/.test(w),
    `${(p.coreLeftM2 || 0).toFixed(0)} ตร.ม.`);
  ok('แกนกลางที่เหลือต้องเล็กกว่าวงเลี้ยวของขบวน',
    p.coreLeftM2 < Math.PI * (3 * R) ** 2, `${(p.coreLeftM2 || 0).toFixed(0)} ตร.ม.`);
}

// ===========================================================================
head('12. ไถวนซ้าย — กรณีผิดปกติต้องไม่ระเบิด');
// ===========================================================================
{
  const safe = (name, ctx) => {
    let r;
    try { r = buildRoute('plowin', ctx); } catch (e) { r = null; }
    ok(name, !!r && Array.isArray(r.waypoints)
      && r.waypoints.every((q) => Number.isFinite(q[0]) && Number.isFinite(q[1]))
      && (r.waypoints.length >= 3 || (r.warnings || []).length > 0));
  };
  safe('ขอบเขตไม่ครบ', ctxFor([at(0, 0), at(10, 0)]));
  safe('แปลงเล็กจนวนไม่ได้', ctxFor(rect(0, 0, 3, 3)));
  safe('แปลงแคบมาก', ctxFor(rect(0, 0, 90, 4)));
  safe('รัศมีเป็นศูนย์', ctxFor(rect(0, 0, 60, 40), [], { radius: 0 }));
  safe('ระยะห่างเส้นใหญ่กว่าแปลง', ctxFor(rect(0, 0, 30, 20), [], { spacing: 50 }));
  safe('กรอบมีจุดซ้ำติดกัน', ctxFor([at(0, 0), at(0, 0), at(60, 0), at(60, 40), at(0, 40)]));
}



console.log('\n==========================================================');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('==========================================================');
process.exit(fail ? 1 : 0);
