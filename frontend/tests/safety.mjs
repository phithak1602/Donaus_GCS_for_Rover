// ==========================================
// กฎความปลอดภัยที่ห้ามหลุด ไม่ว่าจะแก้โค้ดตรงไหน
// ==========================================
//
// รันด้วย:  npm run test:safety
//
// ชุดนี้ไม่ได้ตรวจคณิตศาสตร์ แต่ตรวจ "ข้อตกลง" ที่ทำไว้กับคนใช้งานจริง
// ซึ่งถ้าหลุดไปแล้วรถจะขยับเองหรือค่าที่จูนไว้ในบอร์ดจะถูกเขียนทับ
//
//   1. ปุ่มที่ทำให้รถขยับได้ ต้องถามยืนยันก่อนเสมอ
//   2. ปุ่มหยุด (DISARM / HOLD) ต้องไม่ถาม — ยิ่งกดง่ายยิ่งดี
//   3. ห้ามเขียนพารามิเตอร์ลงบอร์ด เว้นแต่ผู้ใช้ติ๊กสั่งเอง
//   4. หน้าเว็บต้องไม่สั่ง arm / เปลี่ยนโหมด โดยอัตโนมัติจากที่อื่นเลย
import fs from 'node:fs';
import path from 'node:path';

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  ผ่าน  ${name}`); }
  else { fail += 1; console.log(`  ล้มเหลว  ${name}${extra ? ` — ${extra}` : ''}`); }
};
const head = (t) => { console.log(''); console.log(t); };

const read = (p) => fs.readFileSync(path.join('src', p), 'utf8');

/** ไฟล์ .js/.jsx ทั้งหมดใต้ src */
function sources(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sources(p, out);
    else if (e.name.endsWith('.js') || e.name.endsWith('.jsx')) out.push(p);
  }
  return out;
}

console.log('='.repeat(74));
console.log('  กฎความปลอดภัย: รถต้องไม่ขยับเองจากการกดพลาด');
console.log('='.repeat(74));

const settings = read('pages/SettingsPage.jsx');

head('1. คำสั่งที่ทำให้รถขยับ ต้องถามยืนยันก่อน');
{
  /**
   * ปุ่ม ARM กับปุ่มโหมดอยู่ติดกันในหน้าเดียว และเป็นปุ่มกดครั้งเดียวจบ
   * ถ้าเผลอชนโดนตอนรถอยู่ในสนาม รถจะพร้อมขับทันที (ARM)
   * หรือออกวิ่งตามภารกิจทันที (AUTO)
   */
  ok('ตัวครอบคำสั่งรองรับข้อความยืนยัน',
    /const guard = \(fn, confirmMsg[^)]*\) =>/.test(settings));
  ok('ตัวครอบเรียก window.confirm จริงเมื่อมีข้อความ',
    /if \(confirmMsg && !window\.confirm\(confirmMsg\)\) return;/.test(settings));
  ok('ปุ่ม ARM ส่งข้อความยืนยันไปด้วย',
    /sendArm\(true\),\s*'/.test(settings));
  ok('โหมด AUTO มีข้อความยืนยัน', /AUTO:\s*'[^']+'/.test(settings));
  ok('โหมด RTL มีข้อความยืนยัน', /RTL:\s*'[^']+'/.test(settings));
}

head('2. ปุ่มหยุดต้องไม่ถาม');
{
  // DISARM คือการตัดกำลังขับ ยิ่งกดง่ายยิ่งดี ถ้าไปใส่กล่องยืนยันจะช้าตอนฉุกเฉิน
  ok('ปุ่ม DISARM ไม่มีข้อความยืนยัน',
    /sendArm\(false\)\)\}/.test(settings), 'ต้องเรียก guard โดยไม่ส่งข้อความ');
  ok('โหมด HOLD ไม่มีข้อความยืนยัน', /HOLD:\s*null/.test(settings));
}

head('3. ห้ามเขียนพารามิเตอร์ลงบอร์ดเอง');
{
  const planner = read('pages/PlannerPage.jsx');
  ok('ส่ง wpRadius ต่อเมื่อผู้ใช้ติ๊กสั่ง',
    /let wpRadius = null;[\s\S]{0,200}if \(plan\.writeWpRadius\)/.test(planner));
  const cfg = read('config.js');
  ok('ค่าปริยายของการเขียน WP_RADIUS คือปิด', /writeWpRadius:\s*false/.test(cfg));
}

head('4. ไม่มีที่ไหนสั่ง arm หรือเปลี่ยนโหมดโดยอัตโนมัติ');
{
  /**
   * "อัตโนมัติ" = ถูกเรียกจาก useEffect / setInterval / ตอนโหลดหน้า
   * ซึ่งผู้ใช้ไม่ได้เป็นคนสั่ง  ต้องมีแต่ใน onClick เท่านั้น
   */
  const callers = [];
  sources('src').forEach((f) => {
    const src = fs.readFileSync(f, 'utf8');
    src.split(/\r?\n/).forEach((line, i) => {
      if (!/api\.(sendArm|sendMode)\(/.test(line)) return;
      if (/onClick=/.test(line)) return;          // ผู้ใช้กดเอง
      callers.push(`${f}:${i + 1}`);
    });
  });
  ok('เรียก sendArm / sendMode จากปุ่มที่ผู้ใช้กดเท่านั้น', callers.length === 0,
    callers.join(', '));

  const api = read('lib/api.js');
  ok('ยังมีฟังก์ชัน sendArm / sendMode ให้ปุ่มเรียก',
    /sendArm/.test(api) && /sendMode/.test(api));
}

head('5. เส้นทางที่ส่งขึ้นรถต้องมาจากชุดจุดที่ผ่านการตรวจแล้ว');
{
  const planner = read('pages/PlannerPage.jsx');
  const hook = read('hooks/useMissionPlan.js');
  // buildItems ต้องสร้างจาก uploadPlan.points ไม่ใช่ rawWaypoints
  ok('รายการภารกิจสร้างจากเส้นทางที่ลดจุดแล้ว',
    /buildMissionItems\(uploadPlan\.points/.test(hook));
  ok('ปุ่มอัปโหลดใช้ buildItems ของแผน', /plan\.buildItems\(/.test(planner));
}

console.log('');
console.log('='.repeat(74));
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('='.repeat(74));
process.exit(fail > 0 ? 1 : 0);
