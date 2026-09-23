/**
 * เส้นทาง Dubins — ต่อสองจุดที่มีทิศกำหนดไว้ โดยไม่หักเกินรัศมีวงเลี้ยว
 *
 * ทำไมต้องมี
 * ---------
 * ตัววงกลับ Ω ใน rowPath.js รับได้เฉพาะรอยต่อที่ "สวนทางกัน" (กลับตัว ~180°)
 * ซึ่งครอบคลุมแค่หัวแถวของแปลงโล่ง  แปลงที่มีก้อนจริง ๆ รอยต่อส่วนใหญ่เป็น
 * มุมหักตอนอ้อมก้อน 60-120° ซึ่งไม่ใช่การกลับตัว
 *      (วัดกับ a.json: รอยต่อ 62 จุด เป็นมุมกลับตัวจริงแค่ 23 จุด)
 *
 * Dubins ตอบโจทย์ตรงนี้: มันคือเส้นทางที่สั้นที่สุดระหว่างสองท่า
 * (ตำแหน่ง + ทิศ) ของยานที่เลี้ยวได้ไม่เกินความโค้งหนึ่งค่า
 * รับประกันว่า *มีคำตอบเสมอ* และทุกจุดบนเส้นโค้งไม่หักเกินรัศมีที่กำหนด
 * จึงไม่มีจุดที่รถต้องหยุดหมุนอยู่กับที่
 *
 * รูปแบบมีหกอย่าง ประกอบจากสามท่อน — ซ้าย(L) ขวา(R) ตรง(S)
 *      LSL  RSR  LSR  RSL      เลี้ยว-ตรง-เลี้ยว
 *      RLR  LRL                เลี้ยว-เลี้ยว-เลี้ยว  (ได้รูปวงบานออก)
 *
 * มุมหักแคบ ๆ ที่ไม่มีที่ปัด จะได้คำตอบเป็นแบบ CCC หรือ CSC ที่วนออกไปกว้าง
 * แล้ววนกลับเข้าทิศที่ต้องการ — ซึ่งก็คือ "ตีวงกว้าง" ที่ต้องการพอดี
 *
 * ทุกอย่างในไฟล์นี้ทำงานบนพิกัด XY เมตรแบบระนาบ (ผู้เรียกแปลงมาให้เอง)
 * อ้างอิง: Dubins 1957 · สูตรปิดตามฉบับมาตรฐานที่ใช้กันทั่วไป
 */

const TAU = Math.PI * 2;

/** ทดมุมให้อยู่ในช่วง [0, 2π) */
function mod2pi(t) {
  const v = t % TAU;
  return v < 0 ? v + TAU : v;
}

// ---------------------------------------------------------------------------
// หกรูปแบบ — คืนความยาวสามท่อนในหน่วย "เท่าของรัศมี"
// ---------------------------------------------------------------------------

function lsl(a, b, d, sa, sb, ca, cb, cab) {
  const p2 = 2 + d * d - 2 * cab + 2 * d * (sa - sb);
  if (p2 < 0) return null;
  const tmp = Math.atan2(cb - ca, d + sa - sb);
  return { m: 'LSL', t: [mod2pi(-a + tmp), Math.sqrt(p2), mod2pi(b - tmp)] };
}

function rsr(a, b, d, sa, sb, ca, cb, cab) {
  const p2 = 2 + d * d - 2 * cab + 2 * d * (sb - sa);
  if (p2 < 0) return null;
  const tmp = Math.atan2(ca - cb, d - sa + sb);
  return { m: 'RSR', t: [mod2pi(a - tmp), Math.sqrt(p2), mod2pi(-b + tmp)] };
}

function lsr(a, b, d, sa, sb, ca, cb, cab) {
  const p2 = -2 + d * d + 2 * cab + 2 * d * (sa + sb);
  if (p2 < 0) return null;
  const p = Math.sqrt(p2);
  const tmp = Math.atan2(-ca - cb, d + sa + sb) - Math.atan2(-2, p);
  return { m: 'LSR', t: [mod2pi(-a + tmp), p, mod2pi(-mod2pi(b) + tmp)] };
}

function rsl(a, b, d, sa, sb, ca, cb, cab) {
  const p2 = d * d - 2 + 2 * cab - 2 * d * (sa + sb);
  if (p2 < 0) return null;
  const p = Math.sqrt(p2);
  const tmp = Math.atan2(ca + cb, d - sa - sb) - Math.atan2(2, p);
  return { m: 'RSL', t: [mod2pi(a - tmp), p, mod2pi(b - tmp)] };
}

function rlr(a, b, d, sa, sb, ca, cb, cab) {
  const tmp = (6 - d * d + 2 * cab + 2 * d * (sa - sb)) / 8;
  if (Math.abs(tmp) > 1) return null;
  const p = mod2pi(TAU - Math.acos(tmp));
  const t1 = mod2pi(a - Math.atan2(ca - cb, d - sa + sb) + p / 2);
  return { m: 'RLR', t: [t1, p, mod2pi(a - b - t1 + p)] };
}

function lrl(a, b, d, sa, sb, ca, cb, cab) {
  const tmp = (6 - d * d + 2 * cab + 2 * d * (sb - sa)) / 8;
  if (Math.abs(tmp) > 1) return null;
  const p = mod2pi(TAU - Math.acos(tmp));
  const t1 = mod2pi(-a - Math.atan2(ca - cb, d + sa - sb) + p / 2);
  return { m: 'LRL', t: [t1, p, mod2pi(mod2pi(b) - a - t1 + mod2pi(p))] };
}

const FORMS = [lsl, rsr, lsr, rsl, rlr, lrl];

/**
 * เดินไปตามท่อนหนึ่งท่อน แล้วคืนท่าใหม่
 *
 * ยาว = ระยะจริง (เมตร) · โค้ง = +1 เลี้ยวซ้าย, −1 เลี้ยวขวา, 0 ตรง
 */
function step(x, y, yaw, dist, curve, radius) {
  if (curve === 0) {
    return [x + Math.cos(yaw) * dist, y + Math.sin(yaw) * dist, yaw];
  }
  const dyaw = (curve * dist) / radius;
  const cx = x - Math.sin(yaw) * curve * radius;
  const cy = y + Math.cos(yaw) * curve * radius;
  const ny = yaw + dyaw;
  return [cx + Math.sin(ny) * curve * radius, cy - Math.cos(ny) * curve * radius, ny];
}

const CURVE = { L: 1, R: -1, S: 0 };

/**
 * สร้างจุดตลอดเส้นทาง Dubins หนึ่งเส้น
 *
 * ระยะห่างจุดต้องไม่ทำให้มุมต่อจุดเกินที่กำหนด ไม่งั้นเส้นโค้งสวย ๆ
 * จะกลายเป็นมุมหักเวลาบอร์ดอ่านเป็นเส้นตรงต่อกัน
 * (เคยเจอมาแล้วกับตัวหลบก้อน: รัศมี 1 ม. สุ่มทุก 1.2 ม. ได้มุม 74°/จุด)
 */
function samplePath(start, form, radius, spacing, maxTurnDeg) {
  const capBy = radius * ((maxTurnDeg * Math.PI) / 180);
  const sp = Math.max(0.15, Math.min(spacing, capBy));
  const pts = [];
  let [x, y, yaw] = start;
  form.m.split('').forEach((ch, k) => {
    const total = form.t[k] * radius;
    if (total < 1e-9) return;
    const n = Math.max(1, Math.ceil(total / sp));
    const dl = total / n;
    for (let i = 0; i < n; i += 1) {
      [x, y, yaw] = step(x, y, yaw, dl, CURVE[ch], radius);
      pts.push([x, y]);
    }
  });
  return { points: pts, endYaw: yaw };
}

/**
 * หาเส้นทาง Dubins ทุกแบบที่เป็นไปได้ เรียงจากสั้นไปยาว
 *
 *   start / end : [x, y, yaw]  ทิศเป็นเรเดียน
 *   radius      : รัศมีวงเลี้ยวต่ำสุด (เมตร)
 *
 * คืนอาร์เรย์ของ { mode, lengthM, points }
 * ผู้เรียกไล่ตรวจทีละอันได้ว่าอันไหนอยู่ในกรอบและไม่ชนก้อน
 * เส้นที่สั้นที่สุดไม่ได้แปลว่าใช้ได้เสมอ จึงต้องคืนให้ครบทุกแบบ
 */
export function dubinsPaths(start, end, radius, opts = {}) {
  const r = Math.max(0.05, radius);
  const spacing = opts.arcSpacing || Math.max(0.5, r / 3);
  const maxTurnDeg = opts.maxTurnDeg || 30;

  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const D = Math.hypot(dx, dy);
  const d = D / r;
  const theta = D < 1e-9 ? 0 : mod2pi(Math.atan2(dy, dx));
  const a = mod2pi(start[2] - theta);
  const b = mod2pi(end[2] - theta);

  const sa = Math.sin(a);
  const sb = Math.sin(b);
  const ca = Math.cos(a);
  const cb = Math.cos(b);
  const cab = Math.cos(a - b);

  const out = [];
  FORMS.forEach((f) => {
    const res = f(a, b, d, sa, sb, ca, cb, cab);
    if (!res) return;
    if (res.t.some((v) => !Number.isFinite(v) || v < 0)) return;
    const lengthM = res.t.reduce((s, v) => s + v, 0) * r;
    if (!Number.isFinite(lengthM) || lengthM > (opts.maxLengthM || 400)) return;
    const s = samplePath(start, res, r, spacing, maxTurnDeg);
    // ปลายทางต้องลงตรงจุดจริง ๆ ไม่งั้นสูตรเพี้ยน (กันไว้ ไม่ควรเกิด)
    const last = s.points[s.points.length - 1];
    if (!last || Math.hypot(last[0] - end[0], last[1] - end[1]) > Math.max(0.5, r * 0.1)) return;
    out.push({ mode: res.m, lengthM, points: s.points });
  });
  out.sort((p, q) => p.lengthM - q.lengthM);
  return out;
}

/** เส้นทาง Dubins ที่สั้นที่สุด (หรือ null ถ้าหาไม่ได้เลย) */
export function dubinsShortest(start, end, radius, opts = {}) {
  return dubinsPaths(start, end, radius, opts)[0] || null;
}
