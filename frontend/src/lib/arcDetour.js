// ==========================================
// เดินอ้อมสิ่งกีดขวางด้วยส่วนโค้งสัมผัส
// ==========================================
//
// ปัญหาของตัวเดินอ้อมแบบเดิม
// -------------------------
// ตัวเดิมเลาะขอบเขตระยะเผื่อเป็นเส้นหัก แล้วค่อยพยายามปัดมุมทีหลัง
// ซึ่งไม่มีทางสำเร็จ เพราะการปัดมุมคือการ "ตัดเข้าด้านใน" ซึ่งกินเข้าเขตเผื่อพอดี
//
// วัดกับแปลง 100x70 ก้อนรัศมี 8 กับ 7 ม.: ตัวปัดมุมข้าม 34 มุมทุกครั้ง
// ไม่ว่าจะตั้งค่าอย่างไร และขบวนพ่วงพับที่ 105° ทุกจุดที่ขอบเขตระยะเผื่อ
//
// วิธีของไฟล์นี้
// ------------
// วางทางอ้อมเป็นส่วนโค้งตั้งแต่แรก ไม่ใช่เส้นหักแล้วมาแก้
//
//        แถว ───╮                        ╭─── แถว
//               ╰────╮              ╭────╯        โค้ง R ออกจากแถว (สัมผัสแถว)
//                    ╰──────────────╯             โค้ง ρ รอบก้อน (สัมผัสโค้ง R)
//                       ( ก้อน )
//
// เรขาคณิต
// -------
// วางแกน: จุดกำเนิดที่เท้าของเส้นตั้งฉากจากศูนย์ก้อนมายังแนวแถว
//         x ตามแนวแถว · y ตั้งฉากชี้ไปด้านที่จะอ้อม
//
//   ศูนย์ก้อน   C  = (0, −h)   โดย h = ระยะจากศูนย์ก้อนถึงแนวแถว
//   ศูนย์โค้งออก O₁ = (x₁, R)  โดย R = รัศมีที่รถเลี้ยวได้
//
// โค้ง R กับโค้ง ρ ต้องสัมผัสกันแบบโค้งคนละทาง ศูนย์กลางจึงห่างกัน ρ + R
//
//   x₁² + (R + h)² = (ρ + R)²   ⟹   x₁ = −√( (ρ+R)² − (R+h)² )
//
// ต้องมี ρ ≥ h เสมอ ซึ่งจริงอยู่แล้วเพราะแถวถูกก้อนขวาง (h < ρ)
// จุดสัมผัสอยู่บนเส้น O₁→C ห่างจาก O₁ เท่ากับ R
//
// ทุกช่วงของทางอ้อมจึงมีรัศมีความโค้งอย่างน้อย min(R, ρ) ตามที่ต้องการ

import { makeLocalFrame } from './geo.js';

/** ค่าปริยาย */
export const DETOUR_DEFAULTS = {
  /** รัศมีที่รถเลี้ยวได้จริง */
  radius: 3.13,
  /** ระยะจุดบนส่วนโค้ง */
  arcSpacing: 1.2,
};

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const len = (v) => Math.hypot(v[0], v[1]);

/**
 * วงกลมที่ล้อมรูปหลายเหลี่ยมพอดี
 *
 * ใช้วงกลมแทนรูปจริงเพราะทำให้ทางอ้อมเป็นส่วนโค้งเดียวจบ ไม่ต้องไล่ตามเหลี่ยม
 * เสียพื้นที่ไปบ้างสำหรับก้อนที่ยาวเรียว แต่ได้เส้นทางที่พ่วงวิ่งได้จริง
 * ซึ่งสำคัญกว่า (ก้อนที่วาดในหน้าเว็บส่วนใหญ่เป็นวงกลมหรือใกล้เคียงอยู่แล้ว)
 *
 * ราคาที่จ่าย (แถวยาว 100 ม. ผ่ากลางก้อน · รัศมีเลี้ยว 1 ม. · เผื่อ 1 ม.)
 *      ก้อนกลม r=8        เบี่ยงออกข้าง  9.1 ม.
 *      สี่เหลี่ยม 40x6     เบี่ยงออกข้าง 21.7 ม.  (ควรแค่ ~4 ม.)
 *      สี่เหลี่ยม 60x4     เบี่ยงออกข้าง 31.9 ม.  (ควรแค่ ~3 ม.)
 *
 * เคยลองแก้ด้วยการแทนก้อนยาวด้วย "วงเล็กหลายวงเรียงตามแนวยาว" แล้วแย่ลง
 * (40x6 เบี่ยง 21.7 -> 25.4 ม.) เพราะตัวรวมวงที่ทับกันด้านล่างยุบวงทั้งชุด
 * กลับเป็นวงใหญ่วงเดียวอยู่ดี  การแนบรูปทรงจริงต้องเดินตามขอบเขตที่ขยายแล้ว
 * ไม่ใช่แทนด้วยวงกลม — ดู ringDetour.js
 */
export function boundingCircle(poly) {
  let cx = 0;
  let cy = 0;
  for (const p of poly) { cx += p[0]; cy += p[1]; }
  cx /= poly.length;
  cy /= poly.length;
  let r = 0;
  for (const p of poly) r = Math.max(r, Math.hypot(p[0] - cx, p[1] - cy));
  return { c: [cx, cy], r };
}

/** จุดบนส่วนโค้ง (ไม่รวมจุดเริ่ม) */
function arcPts(center, from, sweep, spacing) {
  if (Math.abs(sweep) < 1e-9) return [];
  const r = len(sub(from, center));
  const a0 = Math.atan2(from[1] - center[1], from[0] - center[0]);
  const n = Math.max(2, Math.ceil((Math.abs(sweep) * r) / spacing));
  const out = [];
  for (let i = 1; i <= n; i += 1) {
    const a = a0 + (sweep * i) / n;
    out.push([center[0] + r * Math.cos(a), center[1] + r * Math.sin(a)]);
  }
  return out;
}

/** ทำมุมให้อยู่ในช่วง (−π, π] */
const wrap = (a) => {
  let v = a;
  while (v > Math.PI) v -= 2 * Math.PI;
  while (v <= -Math.PI) v += 2 * Math.PI;
  return v;
};

/**
 * อ้อมก้อนกลมหนึ่งก้อนด้วยส่วนโค้งสัมผัส
 *
 * @param {[number,number]} A จุดต้นแถว (พิกัดท้องถิ่น เมตร)
 * @param {[number,number]} B จุดปลายแถว
 * @param {{c:[number,number], r:number}} circle ก้อนที่ขยายระยะเผื่อแล้ว
 * @param {object} opts
 * @param {number} opts.radius รัศมีที่รถเลี้ยวได้
 * @param {number} opts.arcSpacing ระยะจุดบนส่วนโค้ง
 * @param {1|-1} [opts.side] บังคับด้านที่จะอ้อม (ไม่ระบุ = เลือกด้านที่ใกล้กว่า)
 * @returns {{points, x1, x2, side}|null} null = อ้อมไม่ได้
 */
export function detourOne(A, B, circle, opts = {}) {
  const o = { ...DETOUR_DEFAULTS, ...opts };
  const R = o.radius;
  const rho = circle.r;

  const d = sub(B, A);
  const L = len(d);
  if (L < 1e-6) return null;
  const u = [d[0] / L, d[1] / L];

  // ระยะตามแนวแถวจาก A ถึงเท้าตั้งฉาก และระยะตั้งฉากจากศูนย์ก้อน
  const w = sub(circle.c, A);
  const along = w[0] * u[0] + w[1] * u[1];
  const across = w[0] * -u[1] + w[1] * u[0];   // บวก = ก้อนอยู่ทางซ้ายของทิศ A→B
  const h = Math.abs(across);
  if (h >= rho) return null;                   // ไม่ได้ขวางจริง

  /**
   * เลือกอ้อมด้านตรงข้ามกับที่ศูนย์ก้อนอยู่
   *
   * ถ้าก้อนเยื้องไปทางซ้ายของแถว การอ้อมทางขวาจะสั้นกว่าเสมอ
   * (ระบุ side มาเองได้ ตอนที่ด้านนั้นติดขอบเขตแปลง)
   */
  const side = o.side || (across > 0 ? -1 : 1);
  const n = [-u[1] * side, u[0] * side];       // ตั้งฉาก ชี้ไปด้านที่จะอ้อม

  // ในระบบแกนนี้ศูนย์ก้อนอยู่ที่ y = −h เสมอ
  const inner = (rho + R) ** 2 - (R + h) ** 2;
  if (inner <= 0) return null;
  const half = Math.sqrt(inner);

  // จุดออกจากแถวและกลับเข้าแถว วัดตามแนวแถวจาก A
  const x1 = along - half;
  const x2 = along + half;
  if (x1 <= 0 || x2 >= L) return null;         // ก้อนกินเลยปลายแถว ต้องตัดแถวแทน

  const at = (x, y) => [A[0] + u[0] * x + n[0] * y, A[1] + u[1] * x + n[1] * y];
  const P1 = at(x1, 0);
  const P2 = at(x2, 0);
  const O1 = at(x1, R);
  const O2 = at(x2, R);
  const C = at(along, -h);

  // จุดสัมผัสอยู่บนเส้นเชื่อมศูนย์กลาง ห่างจากศูนย์โค้ง R เท่ากับ R
  const lerp = (P, Q, t) => [P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t];
  const t = R / (rho + R);
  const T1 = lerp(O1, C, t);
  const T2 = lerp(O2, C, t);

  const ang = (center, p) => Math.atan2(p[1] - center[1], p[0] - center[0]);

  // โค้งที่ 1: ออกจากแถวที่ P1 วนรอบ O1 ไปถึง T1 (หันเข้าหาก้อน)
  const s1 = wrap(ang(O1, T1) - ang(O1, P1));
  // โค้งที่ 2: วนรอบก้อนจาก T1 ไป T2 โดยไปทางด้านที่เลือก
  const s2 = wrap(ang(C, T2) - ang(C, T1));
  // โค้งที่ 3: จาก T2 กลับเข้าแถวที่ P2
  const s3 = wrap(ang(O2, P2) - ang(O2, T2));

  const pts = [P1];
  pts.push(...arcPts(O1, P1, s1, o.arcSpacing));
  pts.push(...arcPts(C, T1, s2, o.arcSpacing));
  pts.push(...arcPts(O2, T2, s3, o.arcSpacing));
  // จุดสุดท้ายควรตกที่ P2 พอดี บังคับให้ตรงเป๊ะกันปัดเศษสะสม
  pts[pts.length - 1] = P2;

  return { points: pts, x1, x2, side };
}

/**
 * เดินแถวหนึ่งแถวโดยอ้อมทุกก้อนที่ขวางอยู่ ด้วยส่วนโค้งสัมผัส
 *
 * @param {[number,number]} a จุดต้นแถว [lat,lng]
 * @param {[number,number]} b จุดปลายแถว [lat,lng]
 * @param {Array<Array<[number,number]>>} obstacles ก้อนที่ขยายระยะเผื่อแล้ว [lat,lng][][]
 * @param {object} opts
 * @returns {{points:Array<[number,number]>, detours:number, blocked:boolean}}
 *   blocked = true เมื่อมีก้อนกินเลยปลายแถว ซึ่งอ้อมด้วยวิธีนี้ไม่ได้
 */
export function rowWithArcDetours(a, b, obstacles, opts = {}) {
  const o = { ...DETOUR_DEFAULTS, ...opts };
  const frame = makeLocalFrame(a);
  const A = frame.toXY(a);
  const B = frame.toXY(b);

  const circles = (obstacles || [])
    .filter((ring) => ring && ring.length >= 3)
    .map((ring) => boundingCircle(ring.map((p) => frame.toXY(p))));

  const d = sub(B, A);
  const L = len(d);
  if (L < 1e-6) return { points: [a, b], detours: 0, blocked: false };
  const u = [d[0] / L, d[1] / L];

  /**
   * ก้อนที่ทางอ้อมทับกัน ต้องรวมเป็นก้อนเดียวแล้วอ้อมทีเดียว
   *
   * ถ้าอ้อมทีละก้อนแล้วช่วงที่อ้อมซ้อนกัน เส้นทางจะตัดกันเอง
   * (เคยข้ามทิ้งทั้งคู่ แล้วเส้นทางลากตรงทะลุก้อนทั้งสอง — วัดได้พับ 162°)
   *
   * วงกลมที่ล้อมสองวง: ศูนย์อยู่บนเส้นเชื่อม รัศมี = (ระยะห่าง + r₁ + r₂) / 2
   */
  const merge2 = (p, q) => {
    const dd = len(sub(q.c, p.c));
    if (dd + q.r <= p.r) return p;             // q อยู่ในตัว p แล้ว
    if (dd + p.r <= q.r) return q;
    const rr = (dd + p.r + q.r) / 2;
    const t = (rr - p.r) / dd;
    return { c: [p.c[0] + (q.c[0] - p.c[0]) * t, p.c[1] + (q.c[1] - p.c[1]) * t], r: rr };
  };

  /** ช่วงตามแนวแถวที่ก้อนนี้บังคับให้ต้องอ้อม (null = ไม่ขวาง) */
  const spanOf = (circle) => {
    const r = detourOne(A, B, circle, o);
    return r ? { x1: r.x1, x2: r.x2, hit: r } : null;
  };

  let work = circles.slice();
  let blocked = false;
  for (let round = 0; round < 12; round += 1) {
    const spans = work.map((c) => ({ c, s: spanOf(c) })).filter((e) => e.s);
    spans.sort((p, q) => p.s.x1 - q.s.x1);
    let overlapped = false;
    const next = [];
    for (const e of spans) {
      const last = next[next.length - 1];
      if (last && e.s.x1 <= last.s.x2) {
        last.c = merge2(last.c, e.c);
        last.s = spanOf(last.c) || last.s;
        overlapped = true;
      } else next.push({ ...e });
    }
    // ก้อนที่ไม่ได้ขวางแถวนี้ ปล่อยไว้เฉย ๆ
    work = next.map((e) => e.c);
    if (!overlapped) break;
  }

  // เช็กว่ายังมีก้อนที่ขวางแต่อ้อมไม่ได้ไหม (กินเลยปลายแถว)
  for (const circle of circles) {
    if (spanOf(circle)) continue;
    const w = sub(circle.c, A);
    const along = w[0] * u[0] + w[1] * u[1];
    const across = w[0] * -u[1] + w[1] * u[0];
    if (Math.abs(across) < circle.r && along > -circle.r && along < L + circle.r) blocked = true;
  }

  const hits = work.map(spanOf).filter(Boolean).sort((p, q) => p.x1 - q.x1);
  const out = [a];
  for (const h of hits) h.hit.points.forEach((p) => out.push(frame.toLatLng(p)));
  out.push(b);

  return { points: out, detours: hits.length, blocked };
}

export default { boundingCircle, detourOne, rowWithArcDetours, DETOUR_DEFAULTS };
