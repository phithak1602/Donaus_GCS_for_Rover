// ==========================================
// เส้นทาง Dubins — ต่อสองท่าโดยไม่หักเกินรัศมีวงเลี้ยว
// ==========================================
//
// ทำไมต้องมีชุดนี้
// --------------
// รูปแบบ "ตีวงกลับกว้าง" พึ่งไฟล์นี้ทั้งหมดในการจัดการรอยต่อที่ไม่ใช่
// การกลับตัว 180° (มุมหักตอนอ้อมก้อน ซึ่งเป็นรอยต่อส่วนใหญ่ในแปลงจริง)
//
// สิ่งที่ต้องรับประกัน
//   ก) ปลายทางต้องลงตรงจุดและตรงทิศที่สั่ง ไม่งั้นเส้นทางจะขาดตอน
//   ข) ทุกจุดบนเส้นต้องไม่หักเกินรัศมี ไม่งั้นรถก็ยังต้องหยุดหมุนอยู่ดี
//   ค) ต้องมีคำตอบเสมอ ไม่ว่าสองท่าจะวางตัวยังไง
//
// สูตรปิดพวกนี้พลาดง่ายมาก (มี 6 แบบ แต่ละแบบมีเงื่อนไขของตัวเอง)
// จึงตรวจด้วยการสุ่มท่าเยอะ ๆ แล้ววัดผลลัพธ์จริง ไม่ใช่เทียบกับค่าที่จำไว้

import { dubinsPaths, dubinsShortest } from '../src/lib/dubins.js';

let pass = 0;
let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`  ผ่าน  ${name}`); }
  else { fail += 1; console.log(`  ล้มเหลว  ${name} ${detail}`); }
};
const head = (s) => console.log(`\n--- ${s} ---`);

const TAU = Math.PI * 2;
const norm = (a) => { const v = a % TAU; return v < 0 ? v + TAU : v; };
const angBetween = (a, b) => {
  const d = Math.abs(norm(a) - norm(b));
  return Math.min(d, TAU - d);
};

/** มุมหักสูงสุดต่อจุด และรัศมีความโค้งต่ำสุดที่วัดได้จากจุดจริง */
function inspect(start, pts) {
  const P = [[start[0], start[1]], ...pts];
  let maxTurn = 0;
  let minR = Infinity;
  for (let i = 1; i < P.length - 1; i += 1) {
    const a = Math.atan2(P[i][1] - P[i - 1][1], P[i][0] - P[i - 1][0]);
    const b = Math.atan2(P[i + 1][1] - P[i][1], P[i + 1][0] - P[i][0]);
    const t = angBetween(a, b);
    if (t > maxTurn) maxTurn = t;
    // รัศมีของวงกลมที่ผ่านสามจุด = ครึ่งคอร์ด หารด้วย sin(ครึ่งมุมหัก)
    const chord = Math.hypot(P[i + 1][0] - P[i - 1][0], P[i + 1][1] - P[i - 1][1]);
    if (t > 1e-6) {
      const r = chord / (2 * Math.sin(t / 2));
      if (r < minR) minR = r;
    }
  }
  return { maxTurnDeg: (maxTurn * 180) / Math.PI, minR };
}

console.log('==========================================================');
console.log('  เส้นทาง Dubins');
console.log('==========================================================');

// ===========================================================================
head('1. กรณีที่รู้คำตอบอยู่แล้ว');
// ===========================================================================
{
  const st = dubinsShortest([0, 0, 0], [10, 0, 0], 3);
  ok('ตรงไปข้างหน้า 10 ม. ต้องได้เส้นตรงยาว 10 ม.',
    st && Math.abs(st.lengthM - 10) < 0.01, st ? st.lengthM.toFixed(3) : 'ไม่มีคำตอบ');
  ok('เส้นตรงต้องไม่โค้งเลย', st && inspect([0, 0, 0], st.points).maxTurnDeg < 0.01);

  /**
   * กลับตัว 180° โดยแถวห่างกัน 2 ม. แต่รัศมีวงเลี้ยว 3 ม.
   * ครึ่งวงกลมธรรมดาใช้ไม่ได้ (ต้องห่าง 6 ม.) ต้องบานออกเป็นวง
   */
  const u = dubinsShortest([0, 0, 0], [0, 2, Math.PI], 3);
  ok('กลับตัวในที่แคบกว่าสองเท่ารัศมี ต้องยังมีคำตอบ', !!u);
  ok('คำตอบนั้นต้องเป็นวงบานออก ไม่ใช่ครึ่งวงกลม',
    u && u.lengthM > Math.PI * 3, u ? `${u.lengthM.toFixed(1)} ม.` : '');

  /**
   * มุมหัก 90° ที่จุดเดิม — ไม่มีที่ปัดเลยสักนิด
   * นี่คือรอยต่อแบบที่เจอตอนอ้อมก้อนในแปลงจริง
   */
  const c = dubinsShortest([0, 0, 0], [0, 0, Math.PI / 2], 3);
  ok('มุมหัก 90° ที่จุดเดิม ต้องมีคำตอบ', !!c);
  ok('และต้องเป็นวงกว้าง ไม่ใช่มุมฉาก',
    c && inspect([0, 0, 0], c.points).maxTurnDeg < 30,
    c ? `${inspect([0, 0, 0], c.points).maxTurnDeg.toFixed(1)}°` : '');
}

// ===========================================================================
head('2. ครบทั้งหกแบบ และเรียงจากสั้นไปยาวจริง');
// ===========================================================================
{
  const seen = new Set();
  let rng = 12345;
  const rand = () => { rng = (rng * 1103515245 + 12345) % 2147483648; return rng / 2147483648; };
  let sorted = true;
  for (let k = 0; k < 400; k += 1) {
    const s = [0, 0, rand() * TAU];
    const e = [(rand() - 0.5) * 40, (rand() - 0.5) * 40, rand() * TAU];
    const all = dubinsPaths(s, e, 3, { maxLengthM: 1e9 });
    all.forEach((p) => seen.add(p.mode));
    for (let i = 1; i < all.length; i += 1) if (all[i].lengthM < all[i - 1].lengthM) sorted = false;
  }
  ['LSL', 'RSR', 'LSR', 'RSL', 'RLR', 'LRL'].forEach((m) => {
    ok(`เจอแบบ ${m} จริง`, seen.has(m));
  });
  ok('เรียงจากสั้นไปยาวเสมอ', sorted);
}

// ===========================================================================
head('3. สุ่มท่า 3000 คู่ — ต้องถูกต้องทุกคู่');
// ===========================================================================
{
  let rng = 987654321;
  const rand = () => { rng = (rng * 1103515245 + 12345) % 2147483648; return rng / 2147483648; };
  const R = 3.13;                       // รัศมีจริงของขบวนพ่วง
  let none = 0;
  let badEnd = 0;
  let badYaw = 0;
  let badTurn = 0;
  let badCurve = 0;
  let shortcut = 0;
  let worstTurn = 0;
  let worstCurve = Infinity;

  for (let k = 0; k < 3000; k += 1) {
    const s = [0, 0, rand() * TAU];
    const e = [(rand() - 0.5) * 30, (rand() - 0.5) * 30, rand() * TAU];
    const all = dubinsPaths(s, e, R, { arcSpacing: 1.0, maxTurnDeg: 30, maxLengthM: 1e9 });
    if (!all.length) { none += 1; continue; }
    const D = Math.hypot(e[0] - s[0], e[1] - s[1]);
    all.forEach((p) => {
      const last = p.points[p.points.length - 1];
      if (Math.hypot(last[0] - e[0], last[1] - e[1]) > 0.05) badEnd += 1;
      const prev = p.points[p.points.length - 2] || [s[0], s[1]];
      const yaw = Math.atan2(last[1] - prev[1], last[0] - prev[0]);
      if (angBetween(yaw, e[2]) > 0.25) badYaw += 1;
      const ins = inspect(s, p.points);
      if (ins.maxTurnDeg > worstTurn) worstTurn = ins.maxTurnDeg;
      if (ins.maxTurnDeg > 31) badTurn += 1;
      if (ins.minR < worstCurve) worstCurve = ins.minR;
      if (ins.minR < R * 0.9) badCurve += 1;
      if (p.lengthM < D - 1e-6) shortcut += 1;
    });
  }
  console.log(`     มุมหักสูงสุดที่เจอ ${worstTurn.toFixed(1)}°`
    + ` · รัศมีความโค้งต่ำสุด ${worstCurve.toFixed(2)} ม.`);
  ok('มีคำตอบทุกคู่ ไม่มีคู่ไหนหาไม่ได้เลย', none === 0, `${none} คู่`);
  ok('ปลายทางลงตรงจุดที่สั่งทุกเส้น', badEnd === 0, `${badEnd} เส้น`);
  ok('ปลายทางลงตรงทิศที่สั่งทุกเส้น', badYaw === 0, `${badYaw} เส้น`);
  ok('ไม่มีจุดไหนหักเกินที่ตั้งไว้', badTurn === 0, `${badTurn} เส้น · สูงสุด ${worstTurn.toFixed(1)}°`);
  ok('ความโค้งไม่แคบกว่ารัศมีวงเลี้ยว', badCurve === 0,
    `${badCurve} เส้น · แคบสุด ${worstCurve.toFixed(2)} ม.`);
  ok('ไม่มีเส้นไหนสั้นกว่าระยะตรงระหว่างสองจุด', shortcut === 0, `${shortcut} เส้น`);
}

// ===========================================================================
head('4. ค่าเพี้ยน ๆ ต้องไม่ทำให้ระเบิด');
// ===========================================================================
{
  ok('สองท่าเดียวกันเป๊ะ', dubinsPaths([0, 0, 0], [0, 0, 0], 3).length >= 0);
  ok('รัศมีเป็นศูนย์ ต้องไม่ล่ม', (() => {
    try { dubinsPaths([0, 0, 0], [5, 5, 1], 0); return true; } catch (e) { return false; }
  })());
  ok('รัศมีติดลบ ต้องไม่ล่ม', (() => {
    try { dubinsPaths([0, 0, 0], [5, 5, 1], -3); return true; } catch (e) { return false; }
  })());
  ok('ระยะไกลมาก ๆ ยังคำนวณได้', (() => {
    const r = dubinsShortest([0, 0, 0], [5000, 5000, 2], 3, { maxLengthM: 1e9 });
    return r && Number.isFinite(r.lengthM);
  })());
  ok('จำกัดความยาวแล้ว ต้องไม่มีเส้นที่ยาวเกิน',
    dubinsPaths([0, 0, 0], [0, 0, Math.PI / 2], 3, { maxLengthM: 15 })
      .every((p) => p.lengthM <= 15));
  ok('ทุกจุดที่คืนมาเป็นตัวเลขจริงทั้งหมด',
    dubinsPaths([0, 0, 1], [12, -7, 4], 3, { maxLengthM: 1e9 })
      .every((p) => p.points.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))));
}

console.log('\n==========================================================');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('==========================================================');
process.exit(fail ? 1 : 0);
