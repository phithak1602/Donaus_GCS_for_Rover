// ==========================================
// เดินอ้อมสิ่งกีดขวางโดยแนบตามรูปทรงจริง
// ==========================================
//
// ต่างจาก arcDetour.js อย่างไร
// ---------------------------
// arcDetour.js แทนก้อนทุกรูปด้วย "วงกลมที่ล้อมรอบ" ซึ่งดีกับก้อนกลม ๆ
// แต่กับก้อนที่ยาวเรียวมันใหญ่เกินจริงมาก
//
//      แถวยาว 100 ม. ผ่ากลางก้อน · รัศมีเลี้ยว 1 ม. · เผื่อ 1 ม.
//          ก้อนกลม r=8       เบี่ยงออกข้าง  9.1 ม.   (ควร ~9 ม.)
//          สี่เหลี่ยม 40x6    เบี่ยงออกข้าง 21.7 ม.   (ควร ~4 ม.)
//          สี่เหลี่ยม 60x4    เบี่ยงออกข้าง 31.9 ม.   (ควร ~3 ม.)
//
// ไฟล์นี้เดินตาม "ขอบเขตที่ขยายระยะเผื่อแล้ว" ตรง ๆ ซึ่งเป็นรูปที่มีมุมมนอยู่แล้ว
// (turf.buffer ปัดมุมให้ด้วยรัศมีเท่าระยะเผื่อ) จึงขับตามได้เลยถ้าระยะเผื่อ
// ไม่แคบกว่ารัศมีวงเลี้ยว
//
// รูปร่างเส้นทาง
// -------------
//        แถว ──────╮                          ╭────── แถว
//                  ╰──╮                    ╭──╯          โค้ง R ออกจากแถว
//                     ╰────────────────────╯             เดินตามขอบก้อน
//                     ▓▓▓▓▓ ก้อน ▓▓▓▓▓
//
// เรขาคณิตของรอยต่อ
// -----------------
// วงของโค้ง R มีศูนย์กลางห่างจากแนวแถวเท่ากับ R เสมอ (เพราะต้องสัมผัสแถว)
// จึงเหลือตัวแปรเดียวคือ "เลี้ยวออกจากแถวตรงไหน"
//
//      หาจุด t ที่ทำให้  ระยะจาก (t, ±R) ถึงขอบก้อน = R
//
// นั่นคือเงื่อนไขสัมผัสภายนอกระหว่างวง R กับขอบก้อนพอดี หาได้ด้วยการแบ่งครึ่ง
// เพราะยิ่งถอยหลังออกจากก้อน ระยะยิ่งมากขึ้นเรื่อย ๆ
//
// ผลคือทุกช่วงของเส้นทางมีรัศมีความโค้งอย่างน้อย min(R, ระยะเผื่อ)
// รถจึงไม่ต้องหยุดหมุนอยู่กับที่เลย

import { makeLocalFrame } from './geo.js';

export const RING_DETOUR_DEFAULTS = {
  /** รัศมีที่รถเลี้ยวได้จริง */
  radius: 1.0,
  /** ระยะระหว่างจุดบนส่วนโค้งและบนขอบก้อน */
  arcSpacing: 1.2,
  /** ถอยหลังหาจุดเลี้ยวออกได้ไกลสุดกี่เท่าของรัศมี */
  searchSpan: 60,
  /**
   * เว้นระยะจากขอบก้อน (เมตร)
   *
   * เส้นทางเดินตามขอบพอดีเป๊ะไม่ได้ เพราะด่านตรวจความปลอดภัยใช้
   * booleanPointInPolygon ซึ่งนับ "จุดบนขอบ" ว่าอยู่ข้างใน ทางอ้อมที่ถูกต้อง
   * จึงถูกปฏิเสธทั้งหมด แล้วระบบถอยไปใช้วงกลมล้อมรอบเหมือนเดิม
   * (เคยพลาดตรงนี้: ก้อนยาว 50x8 ได้เส้นทางเท่าเดิมเป๊ะ ๆ ทั้งที่ควรสั้นลงมาก)
   *
   * 8 ซม. เล็กพอที่จะไม่กระทบรูปเส้นทาง แต่มากพอให้พ้นการปัดเศษ
   */
  edgeMargin: 0.08,
  /**
   * มุมสูงสุดต่อจุดบนส่วนโค้ง (องศา)
   *
   * ระยะจุดอย่างเดียวคุมไม่พอ เพราะโค้งรัศมีเล็กกับระยะจุดเท่ากันได้มุมคนละเรื่อง
   *      รัศมี 1.0 ม. · จุดห่าง 1.2 ม.  ->  2·asin(0.6) = 74° ต่อจุด
   * ซึ่งเกินขีดที่บอร์ดหยุดหมุน (60°) ทั้งที่รูปโค้งเองไม่มีปัญหาเลย
   * (วัดกับสี่เหลี่ยมเอียง 45°: เจอมุม 71° ที่จุดที่สองของเส้นทางพอดี)
   *
   * 45° เผื่อจากขีด 60° ไว้พอสมควร และเพิ่มจุดเฉพาะบนโค้งเล็ก ๆ เท่านั้น
   */
  arcMaxTurnDeg: 45,
};

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const len = (v) => Math.hypot(v[0], v[1]);

/** ทำมุมให้อยู่ในช่วง (−π, π] */
const wrap = (a) => {
  let v = a;
  while (v > Math.PI) v -= 2 * Math.PI;
  while (v <= -Math.PI) v += 2 * Math.PI;
  return v;
};

/** ระยะจากจุดถึงส่วนของเส้นตรง พร้อมจุดที่ใกล้ที่สุดและตำแหน่งบนเส้น */
function segNear(p, a, b) {
  const vx = b[0] - a[0];
  const vy = b[1] - a[1];
  const L2 = vx * vx + vy * vy;
  let t = L2 > 1e-18 ? ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / L2 : 0;
  t = Math.max(0, Math.min(1, t));
  const q = [a[0] + vx * t, a[1] + vy * t];
  return { d: len(sub(p, q)), q, t };
}

/**
 * ระยะจากจุดถึง "ขอบ" ของรูปหลายเหลี่ยม พร้อมจุดที่ใกล้ที่สุด
 *
 * ใช้ระยะถึงขอบ ไม่ใช่ระยะแบบมีเครื่องหมาย เพราะเราสนใจแค่การสัมผัสจากด้านนอก
 * (จุดที่เราเอามาถามอยู่นอกก้อนเสมอ เพราะมันอยู่ห่างแนวแถว R ในด้านที่จะอ้อม)
 */
function ringNear(p, ring) {
  let best = { d: Infinity, q: null, i: -1, t: 0 };
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const r = segNear(p, ring[j], ring[i]);
    if (r.d < best.d) best = { d: r.d, q: r.q, i: j, t: r.t };
  }
  return best;
}

/**
 * เปลือกนูนของชุดจุด (monotone chain)
 *
 * ใช้กับก้อนที่เว้าลึก เช่นรูปดาวหรือรูปหยักแรง
 * การเดินตามขอบจริงของรูปพวกนี้ต้องมุดเข้าซอกแล้วถอยออก ซึ่งเป็นการหักกลับ
 * เกือบ 180° (วัดได้ 120-144°) รถจะต้องหยุดหมุน
 *
 * เดินอ้อมรอบเปลือกนูนแทนจะเรียบตลอด และไม่เสียอะไรเลย เพราะเส้นทางไม่มี
 * เหตุผลต้องมุดเข้าไปในซอกของก้อนอยู่แล้ว
 */
function convexHull(pts) {
  if (pts.length < 4) return pts.slice();
  const p = pts.slice().sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  const cross = (o, a, b) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper = [];
  for (let i = p.length - 1; i >= 0; i -= 1) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/** จุดอยู่ในรูปหลายเหลี่ยมไหม */
function inRing(p, ring) {
  let on = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > p[1]) !== (yj > p[1])
      && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi + 1e-18) + xi) on = !on;
  }
  return on;
}

/**
 * จุดบนส่วนโค้ง (ไม่รวมจุดเริ่ม)
 *
 * ซอยตามระยะและตามมุมพร้อมกัน — โค้งรัศมีเล็กต้องซอยถี่กว่าถึงจะไม่หักคม
 */
function arcPts(center, from, sweep, spacing, maxTurnDeg = 45) {
  if (Math.abs(sweep) < 1e-9) return [];
  const r = len(sub(from, center));
  const a0 = Math.atan2(from[1] - center[1], from[0] - center[0]);
  const byAngle = Math.ceil(Math.abs(sweep) / ((maxTurnDeg * Math.PI) / 180));
  const n = Math.max(2, Math.ceil((Math.abs(sweep) * r) / spacing), byAngle);
  const out = [];
  for (let k = 1; k <= n; k += 1) {
    const a = a0 + (sweep * k) / n;
    out.push([center[0] + r * Math.cos(a), center[1] + r * Math.sin(a)]);
  }
  return out;
}

/**
 * เดินตามขอบก้อนจากจุดหนึ่งไปอีกจุดหนึ่ง
 *
 * @param {Array<[number,number]>} ring ขอบก้อน (ปิดวงโดยปริยาย)
 * @param {{i:number,t:number,q:number[]}} from จุดเริ่ม (อยู่บนขอบ)
 * @param {{i:number,t:number,q:number[]}} to จุดจบ
 * @param {1|-1} dir ทิศเดิน (+1 = ตามลำดับจุด)
 * @param {number} spacing ระยะระหว่างจุด
 */
function walkRing(ring, from, to, dir, spacing) {
  const n = ring.length;
  const out = [from.q];
  let i = from.i;
  let guard = 0;
  // จุดยอดถัดไปตามทิศที่เดิน
  let next = dir > 0 ? (i + 1) % n : i;
  while (guard < n + 2) {
    guard += 1;
    // ถึงช่วงปลายทางแล้วหรือยัง
    if (i === to.i && ((dir > 0 && to.t >= (i === from.i ? from.t : 0))
      || (dir < 0 && to.t <= (i === from.i ? from.t : 1)))) {
      break;
    }
    const v = ring[next];
    const last = out[out.length - 1];
    const d = len(sub(v, last));
    const steps = Math.max(1, Math.ceil(d / spacing));
    for (let k = 1; k <= steps; k += 1) {
      out.push([last[0] + (v[0] - last[0]) * (k / steps),
        last[1] + (v[1] - last[1]) * (k / steps)]);
    }
    i = dir > 0 ? (i + 1) % n : (i - 1 + n) % n;
    next = dir > 0 ? (i + 1) % n : i;
  }
  // ต่อท้ายด้วยจุดปลายทางจริง
  const last = out[out.length - 1];
  const d = len(sub(to.q, last));
  const steps = Math.max(1, Math.ceil(d / spacing));
  for (let k = 1; k <= steps; k += 1) {
    out.push([last[0] + (to.q[0] - last[0]) * (k / steps),
      last[1] + (to.q[1] - last[1]) * (k / steps)]);
  }
  return out;
}

/**
 * อ้อมก้อนหนึ่งก้อนโดยแนบตามขอบ
 *
 * ทำงานในระบบพิกัดของแถว: x ตามแนวแถว · y ตั้งฉาก · แถวอยู่ที่ y = 0
 *
 * @returns {{points:Array<[number,number]>, xIn:number, xOut:number}|null}
 */
function detourAlongRing(ringXY, L, side, o) {
  const R = o.radius;
  const sp = o.arcSpacing;

  // ---- ก้อนขวางแถวตรงไหน ----
  let xIn = Infinity;
  let xOut = -Infinity;
  for (let i = 0, j = ringXY.length - 1; i < ringXY.length; j = i, i += 1) {
    const a = ringXY[j];
    const b = ringXY[i];
    if ((a[1] > 0) === (b[1] > 0)) continue;          // ไม่ตัดเส้น y = 0
    const t = a[1] / (a[1] - b[1]);
    const x = a[0] + (b[0] - a[0]) * t;
    xIn = Math.min(xIn, x);
    xOut = Math.max(xOut, x);
  }
  if (!(xOut > xIn)) return { fail: 'ไม่ขวางแถว' };

  /**
   * หาจุดเลี้ยวออกจากแถว
   *
   * ศูนย์วงโค้งอยู่ที่ (t, side·R) เสมอ เพราะต้องสัมผัสแถว
   * เงื่อนไขคือระยะจากศูนย์วงถึงขอบก้อนต้องเท่ากับ R พอดี (สัมผัสภายนอก)
   */
  const findTangent = (fromX, dirBack) => {
    const f = (t) => ringNear([t, side * R], ringXY).d - R;
    let near = fromX;
    let far = fromX + dirBack * o.searchSpan * Math.max(R, 1);
    if (f(near) > 0) near = fromX + dirBack * 0.01;    // เผื่อหลุดขอบเล็กน้อย
    if (f(far) < 0) return null;                       // ถอยไกลแล้วยังไม่พ้น
    for (let k = 0; k < 60; k += 1) {
      const mid = (near + far) / 2;
      if (f(mid) < 0) near = mid; else far = mid;
    }
    const t = far;
    const center = [t, side * R];
    const hit = ringNear(center, ringXY);
    return { t, center, hit };
  };

  const inSide = findTangent(xIn, -1);
  const outSide = findTangent(xOut, +1);
  if (!inSide || !outSide) return { fail: 'หาจุดเลี้ยวออกจากแถวไม่ได้' };

  // ---- โค้งออกจากแถว ----
  const start = [inSide.t, 0];
  const a0 = Math.atan2(-side * R, 0);
  const a1 = Math.atan2(inSide.hit.q[1] - inSide.center[1],
    inSide.hit.q[0] - inSide.center[0]);
  let sweepIn = wrap(a1 - a0);
  if (Math.sign(sweepIn) !== Math.sign(side)) sweepIn += side * 2 * Math.PI;

  // ---- โค้งกลับเข้าแถว ----
  const b0 = Math.atan2(outSide.hit.q[1] - outSide.center[1],
    outSide.hit.q[0] - outSide.center[0]);
  const b1 = Math.atan2(-side * R, 0);
  let sweepOut = wrap(b1 - b0);
  if (Math.sign(sweepOut) !== Math.sign(side)) sweepOut += side * 2 * Math.PI;

  // ---- เดินตามขอบ: เลือกทิศที่วนไปทางด้านที่เลือกไว้ ----
  const tryDir = (dir) => walkRing(ringXY, inSide.hit, outSide.hit, dir, sp);
  const wA = tryDir(1);
  const wB = tryDir(-1);
  const scoreOf = (w) => {
    if (!w || w.length < 2) return -Infinity;
    let mn = Infinity;
    for (const p of w) mn = Math.min(mn, side * p[1]);
    return mn;                                          // อยู่ฝั่งที่เลือกตลอดไหม
  };
  const walk = scoreOf(wA) >= scoreOf(wB) ? wA : wB;
  if (!walk || walk.length < 2) return { fail: 'เดินตามขอบก้อนไม่ได้' };

  const pts = [start];
  arcPts(inSide.center, start, sweepIn, sp, o.arcMaxTurnDeg).forEach((p) => pts.push(p));
  walk.slice(1).forEach((p) => pts.push(p));
  arcPts(outSide.center, outSide.hit.q, sweepOut, sp, o.arcMaxTurnDeg).forEach((p) => pts.push(p));
  pts.push([outSide.t, 0]);

  /**
   * ดันจุดที่แนบขอบเกินไปให้ออกมาเล็กน้อย
   *
   * ทำทีเดียวตอนท้ายกับทุกจุด ครอบคลุมทั้งจุดสัมผัสและจุดบนขอบ
   * ระยะที่ดันเล็กมาก (8 ซม.) จึงไม่เปลี่ยนรูปเส้นทางและไม่เพิ่มมุมหัก
   */
  const m = o.edgeMargin;
  const cleared = pts.map((p) => {
    const nr = ringNear(p, ringXY);
    if (nr.d >= m) return p;
    let dir = sub(p, nr.q);
    let dl = len(dir);
    if (dl < 1e-9) {
      // อยู่บนขอบพอดี — ใช้เส้นตั้งฉากของด้านนั้นแทน แล้วเลือกทิศที่ออกนอกก้อน
      const a = ringXY[nr.i];
      const b = ringXY[(nr.i + 1) % ringXY.length];
      const tv = [b[0] - a[0], b[1] - a[1]];
      const tl = len(tv) || 1;
      dir = [-tv[1] / tl, tv[0] / tl];
      if (inRing([p[0] + dir[0] * 0.01, p[1] + dir[1] * 0.01], ringXY)) {
        dir = [-dir[0], -dir[1]];
      }
      dl = 1;
    }
    const k = (m - nr.d) / dl;
    return [p[0] + dir[0] * k, p[1] + dir[1] * k];
  });

  /**
   * ตัดจุดที่ชิดกันเกินไปทิ้ง
   *
   * ตรงรอยต่อระหว่างส่วนโค้งกับการเดินตามขอบ จุดสัมผัสมักอยู่เกือบทับ
   * จุดยอดถัดไปของขอบพอดี ทำให้เกิดจุดห่างกันไม่กี่มิลลิเมตร
   * พอถูกดันออกจากขอบคนละทิศเล็กน้อย มันจะกลายเป็น "ถอยหลัง" นิดเดียว
   * ซึ่งวัดเป็นมุมได้เกือบ 180° แล้วทางอ้อมทั้งเส้นถูกปฏิเสธทิ้ง
   *
   * วัดกับรูปรี 2:1 : จุดที่ i=4 ถอยหลัง 9 มม. ทำให้เกิดมุม 177°
   * ทั้งที่เส้นทางที่เหลือเรียบสนิท (มุมอื่นไม่เกิน 39°)
   *
   * เกณฑ์ผูกกับระยะจุดบนโค้ง เพื่อไม่ให้ตัดจุดที่จำเป็นบนโค้งแคบ ๆ ทิ้ง
   */
  const minGap = Math.max(0.12, sp * 0.15);
  const tight = [];
  cleared.forEach((p, i) => {
    const last = tight[tight.length - 1];
    // จุดแรกกับจุดสุดท้ายต้องอยู่เสมอ (เป็นรอยต่อกับแถว)
    if (!last || i === cleared.length - 1 || len(sub(p, last)) >= minGap) tight.push(p);
  });

  // ต้องเดินหน้าเสมอ ไม่ย้อนกลับออกนอกช่วง
  if (!(inSide.t < xIn && outSide.t > xOut)) return { fail: 'จุดเลี้ยวออกย้อนทิศ' };
  if (inSide.t < -0.5 * L || outSide.t > 1.5 * L) return { fail: 'ต้องเลี้ยวออกไกลเกินปลายแถว' };
  return { points: tight, xIn: inSide.t, xOut: outSide.t };
}

/**
 * เดินแถวหนึ่งแถวโดยอ้อมทุกก้อนที่ขวาง แบบแนบตามรูปทรงจริง
 *
 * คืนค่ารูปแบบเดียวกับ rowWithArcDetours เพื่อให้สลับใช้แทนกันได้
 *
 * @param {[number,number]} a จุดต้นแถว [lat,lng]
 * @param {[number,number]} b จุดปลายแถว [lat,lng]
 * @param {Array<Array<[number,number]>>} obstacles ก้อนที่ขยายระยะเผื่อแล้ว
 * @param {object} opts
 * @returns {{points:Array<[number,number]>, detours:number, blocked:boolean}}
 */
export function rowWithRingDetours(a, b, obstacles, opts = {}) {
  const o = { ...RING_DETOUR_DEFAULTS, ...opts };
  const frame = makeLocalFrame(a);
  const A = frame.toXY(a);
  const B = frame.toXY(b);
  const d = sub(B, A);
  const L = len(d);
  if (L < 1e-6) return { points: [a, b], detours: 0, blocked: false };

  // ระบบพิกัดของแถว: x ตามแนวแถว · y ตั้งฉาก (ซ้ายมือ)
  const u = [d[0] / L, d[1] / L];
  const n = [-u[1], u[0]];
  const toRow = (p) => {
    const v = sub(p, A);
    return [v[0] * u[0] + v[1] * u[1], v[0] * n[0] + v[1] * n[1]];
  };
  const fromRow = (p) => [A[0] + u[0] * p[0] + n[0] * p[1],
    A[1] + u[1] * p[0] + n[1] * p[1]];

  const rings = (obstacles || [])
    .filter((r) => r && r.length >= 3)
    .map((r) => r.map((p) => toRow(frame.toXY(p))));

  // ปลายแถวจมอยู่ในก้อน = อ้อมด้วยวิธีนี้ไม่ได้
  for (const r of rings) {
    if (inRing([0, 0], r) || inRing([L, 0], r)) {
      return { points: [a, b], detours: 0, blocked: true, reason: 'ปลายแถวจมอยู่ในก้อน' };
    }
  }

  /** ก้อนนี้ขวางแถวหรือเปล่า (คนละเรื่องกับ "ขวางแล้วอ้อมไม่ได้") */
  const blocksRow = (r) => {
    for (let i = 0, j = r.length - 1; i < r.length; j = i, i += 1) {
      if ((r[j][1] > 0) === (r[i][1] > 0)) continue;
      const t = r[j][1] / (r[j][1] - r[i][1]);
      const x = r[j][0] + (r[i][0] - r[j][0]) * t;
      if (x > 0 && x < L) return true;
    }
    return false;
  };

  const found = [];
  for (const r of rings) {
    /**
     * ก้อนที่ไม่ได้ขวางแถวนี้ ให้ข้ามไปเฉย ๆ
     *
     * เดิมนับรวมเป็น "อ้อมไม่ได้" ทั้งแถว ทำให้แถวที่โล่งสนิทถูกปฏิเสธไปด้วย
     * แล้วระบบถอยไปใช้วงกลมล้อมรอบทั้งที่ไม่มีอะไรต้องอ้อมเลย
     * (วัดกับแปลงก้อนยาว: ใช้วิธีแนบรูปได้แค่ 3 จาก 27 แถว)
     */
    if (!blocksRow(r)) continue;
    /**
     * ลองอ้อมทั้งสองด้าน แล้วเลือกด้านที่เบี่ยงออกน้อยกว่า
     *
     * นี่คือหัวใจที่ทำให้ก้อนยาวเรียวได้ประโยชน์: ด้านที่ "บาง" จะชนะเสมอ
     * ต่างจากวงกลมล้อมรอบซึ่งเบี่ยงเท่ากันทุกด้านอยู่แล้ว
     */
    /**
     * ลองทั้ง "ขอบจริง" และ "เปลือกนูน" แล้วเลือกอันที่เรียบพอและอ้อมน้อยที่สุด
     *
     * ขอบจริงแนบรูปทรงได้ดีที่สุดถ้ารูปนูนอยู่แล้ว
     * แต่ถ้ารูปเว้าลึก การเดินตามขอบต้องมุดเข้าซอกแล้วถอยออก = หักกลับเกือบ 180°
     * เปลือกนูนแก้ปัญหานั้นโดยไม่เสียอะไร เพราะไม่มีเหตุผลต้องเข้าไปในซอก
     */
    const limit = o.arcMaxTurnDeg * 1.3;
    const maxTurnOf = (pts) => {
      let mx = 0;
      for (let i = 1; i < pts.length - 1; i += 1) {
        const v1 = sub(pts[i], pts[i - 1]);
        const v2 = sub(pts[i + 1], pts[i]);
        const n1 = len(v1);
        const n2 = len(v2);
        if (n1 < 1e-9 || n2 < 1e-9) continue;
        const dot = Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / (n1 * n2)));
        mx = Math.max(mx, (Math.acos(dot) * 180) / Math.PI);
      }
      return mx;
    };

    let best = null;
    let why = 'ไม่ทราบสาเหตุ';
    const hull = convexHull(r);
    /**
     * บังคับด้านที่จะอ้อมได้ (opts.side)
     *
     * ตัวเลือกโดยปริยายคือ "ด้านที่เบี่ยงออกน้อยกว่า" ซึ่งไม่รู้จักขอบเขตแปลง
     * ก้อนใหญ่ที่อยู่ค่อนไปทางขอบ ด้านที่แคบกว่ามักเป็นด้านที่ทะลุออกนอกแปลง
     * ผู้เรียกจึงต้องลองบังคับอีกด้านได้ เหมือนที่ตัวเดินอ้อมแบบวงกลมทำ
     */
    const sides = o.side ? [o.side] : [1, -1];
    for (const cand of [r, hull]) {
      for (const side of sides) {
        const r2 = detourAlongRing(cand, L, side, o);
        if (!r2 || r2.fail) { if (r2 && r2.fail) why = r2.fail; continue; }
        let off = 0;
        for (const p of r2.points) off = Math.max(off, Math.abs(p[1]));
        const mt = maxTurnOf(r2.points);
        const cur = { ...r2, off, smooth: mt <= limit };
        // เรียบพอมาก่อนเสมอ แล้วค่อยเลือกอันที่อ้อมน้อยที่สุด
        if (!best
          || (cur.smooth && !best.smooth)
          || (cur.smooth === best.smooth && off < best.off)) best = cur;
      }
      // ขอบจริงใช้ได้แล้วก็ไม่ต้องลองเปลือกนูน (แนบรูปทรงได้ดีกว่า)
      if (best && best.smooth) break;
    }
    if (!best) return { points: [a, b], detours: 0, blocked: true, reason: why };
    found.push(best);
  }

  if (!found.length) return { points: [a, b], detours: 0, blocked: false };

  found.sort((p, q) => p.xIn - q.xIn);
  // ทางอ้อมสองก้อนซ้อนกัน วิธีนี้ยังจัดการไม่ได้ ให้ผู้เรียกถอยไปใช้วิธีอื่น
  for (let i = 1; i < found.length; i += 1) {
    if (found[i].xIn < found[i - 1].xOut) {
      return { points: [a, b], detours: 0, blocked: true, reason: 'ทางอ้อมสองก้อนซ้อนกัน' };
    }
  }

  const out = [[0, 0]];
  for (const f of found) {
    out.push([f.xIn, 0]);
    f.points.slice(1).forEach((p) => out.push(p));
  }
  out.push([L, 0]);

  // ตัดจุดที่ซ้อนกันจนแทบเป็นจุดเดียว
  const cleaned = [];
  for (const p of out) {
    const last = cleaned[cleaned.length - 1];
    if (!last || len(sub(p, last)) > 1e-6) cleaned.push(p);
  }

  return {
    points: cleaned.map((p) => frame.toLatLng(fromRow(p))),
    detours: found.length,
    blocked: false,
  };
}

export default { rowWithRingDetours, RING_DETOUR_DEFAULTS };
