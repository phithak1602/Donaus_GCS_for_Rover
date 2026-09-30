// ทดสอบปุ่ม ! ที่เก็บคำอธิบายไว้ข้างใน (components/common/InfoTip.jsx)
//
// สิ่งที่ผู้ใช้ขอ: "คำอธิบายเยอะเกินไป ทำเป็นปุ่ม ! คลิกดูรายละเอียดได้ไหม"
//
// สัญญาที่ต้องเชื่อถือได้
//   1. คำเตือนและตัวเลขสถานะต้องไม่ถูกซ่อน — ซ่อนแล้วคนไม่เห็นก็ไร้ประโยชน์
//   2. กล่องคำอธิบายต้องไม่โดนแผงข้างตัดขอบ และต้องปิดได้หลายทาง
//   3. เปิดโหมด "แสดงคำอธิบายแบบเต็ม" แล้วต้องกลับไปเห็นข้อความเหมือนเดิมทุกจุด
import fs from 'node:fs';
import path from 'node:path';

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  ผ่าน  ${name}`); }
  else { fail += 1; console.log(`  ล้มเหลว  ${name}${extra ? ` — ${extra}` : ''}`); }
};
const head = (t) => { console.log(''); console.log(`--- ${t} ---`); };
const read = (p) => fs.readFileSync(path.join('src', p), 'utf8');
const code = (p) => read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

console.log('==========================================================');
console.log('ปุ่ม ! คำอธิบาย');
console.log('==========================================================');

// ---------------------------------------------------------------------------
head('1. ตัวปุ่มและกล่องคำอธิบาย');
{
  const c = code('components/common/InfoTip.jsx');
  ok('กดเพื่อเปิด ไม่ใช่ชี้ค้าง (ใช้บนแท็บเล็ตได้)', /onClick=\{\(e\) => \{ e\.stopPropagation\(\); setOpen/.test(c));
  /**
   * แผงข้างของหน้าวางแผนตั้ง transform ไว้ ทำให้ position: fixed อ้างอิงกับแผงนั้น
   * ไม่ใช่หน้าจอ กล่องเลยไปโผล่นอกจอ (วัดได้ left 2519 ทั้งที่จอกว้าง 1582)
   * การวาดผ่าน portal ที่ body แก้ปัญหานี้
   */
  ok('วาดกล่องที่ระดับ body (กันแผงข้างตัดขอบ/เลื่อนตำแหน่ง)',
    /createPortal\(/.test(c) && /document\.body/.test(c));
  ok('ปิดด้วยการคลิกข้างนอก', /mousedown/.test(c));
  ok('ปิดด้วยปุ่ม Esc', /Escape/.test(c));
  ok('เลื่อนแผงแล้วกล่องตามปุ่มไป', /addEventListener\('scroll', place, true\)/.test(c));
  ok('ดึงกลับเมื่อจะล้นขอบจอ', /Math\.min\(window\.innerWidth - POP_W - 8/.test(c));
  /**
   * ปุ่มที่อยู่ล่าง ๆ ของแถบข้างทำให้กล่องยื่นพ้นขอบล่าง (เจอจริง 11 จาก 14 ปุ่ม)
   * วัดความสูงจริงหลังวาดแล้วค่อยดึงกลับ จึงรองรับได้ทั้งคำอธิบายสั้นและยาว
   */
  ok('ดึงกล่องกลับเข้าจอเมื่อยื่นพ้นขอบล่าง',
    /useLayoutEffect/.test(c) && /window\.innerHeight - 8 - r\.height/.test(c));
  ok('มีป้ายบอกหัวข้อในกล่อง', /infotip-pop-title/.test(c));
  ok('อ่านออกด้วยโปรแกรมอ่านหน้าจอ', /aria-label/.test(c) && /aria-expanded/.test(c));
}

// ---------------------------------------------------------------------------
head('2. โหมดแสดงคำอธิบายแบบเต็ม');
{
  const h = code('hooks/useHelpMode.js');
  ok('ค่าปริยายคือเก็บไว้หลังปุ่ม !', /getItem\(KEY\) === '1'/.test(h));
  ok('จำค่าไว้ข้ามการเปิดใหม่', /localStorage\.setItem\(KEY/.test(h));
  /**
   * ค่านี้ถูกอ่านจากหลายสิบจุด แต่เปลี่ยนจากหน้าตั้งค่าที่เดียว
   * storage event ของเบราว์เซอร์ไม่ยิงให้แท็บที่เขียนเอง จึงต้องกระจายเอง
   * ไม่งั้นสลับค่าแล้วแผงอื่นไม่รู้จนกว่าจะรีเฟรช
   */
  ok('สลับค่าแล้วทุกแผงรู้ทันที', /listeners\.forEach/.test(h));
  ok('แท็บอื่นสลับค่าก็ตามด้วย', /'storage'/.test(h));

  const c = code('components/common/InfoTip.jsx');
  ok('เปิดโหมดเต็มแล้วกางข้อความแทนปุ่ม', /if \(always\)/.test(c) && /infotip-always/.test(c));

  const s = code('pages/SettingsPage.jsx');
  ok('มีสวิตช์ในหน้าตั้งค่าระบบ', /แสดงคำอธิบายแบบเต็มทุกแผง/.test(s));
  ok('สวิตช์ผูกกับค่ากลางจริง', /useHelpMode\(\)/.test(s) && /setAlways\(e\.target\.checked\)/.test(s));
  ok('บอกผู้ใช้ว่าคำเตือนไม่เคยถูกซ่อน', /คำเตือนและตัวเลขสถานะไม่เคยถูกซ่อน/.test(s));
}

// ---------------------------------------------------------------------------
head('3. แผงที่แปลงแล้ว — ซ่อนเฉพาะคำอธิบาย ไม่ซ่อนคำเตือน');
{
  const panels = [
    ['components/planner/PathSettingsSection.jsx', 'ตั้งค่าเส้นทาง'],
    ['components/planner/RoutePatternSection.jsx', 'ลดจุดหยุดหมุน'],
    ['components/planner/PathEditSection.jsx', 'แก้ไขเส้นทางเอง'],
    ['components/planner/TextRouteSection.jsx', 'เส้นทางแบบตัวอักษร'],
  ];
  panels.forEach(([file, name]) => {
    const c = code(file);
    ok(`${name} — ใช้ปุ่ม !`, /<InfoTip/.test(c));
    ok(`${name} — import ครบ`, /import InfoTip/.test(c));
  });

  /**
   * ของที่ห้ามหายไปหลังแปลง — ถ้าเผลอยัดเข้าปุ่ม ! ผู้ใช้จะไม่เห็นตอนที่ต้องเห็น
   */
  const ps = read('components/planner/PathSettingsSection.jsx');
  ok('ตั้งค่าเส้นทาง — คำเตือน "ล้อจะทับก้อน" ยังอยู่บนหน้า',
    /accent-yellow[\s\S]{0,200}ล้อจะทับก้อน/.test(ps));
  ok('ตั้งค่าเส้นทาง — ตัวเลขครึ่งความกว้างขบวนยังอยู่บนหน้า',
    /ครึ่งความกว้างขบวนตอนนี้/.test(ps) && !/<InfoTip[\s\S]{0,400}ครึ่งความกว้างขบวนตอนนี้/.test(ps));

  const pe = read('components/planner/PathEditSection.jsx');
  ok('แก้ไขเส้นทาง — จำนวนจุดที่เกินเกณฑ์ยังอยู่บนหน้า', /จุดที่เกินเกณฑ์/.test(pe));
  ok('แก้ไขเส้นทาง — ข้อความเตือนของแต่ละจุดยังอยู่บนหน้า',
    /รถหยุดหมุนอยู่กับที่ \$\{f0\(current\.deg\)\}°/.test(pe));
}

// ---------------------------------------------------------------------------
head('4. คำเตือนและตัวเลขสถานะต้องไม่ถูกซ่อนเข้าไปในปุ่ม !');
{
  /**
   * ตรวจโดยนับแท็กเปิด/ปิดก่อนตำแหน่งข้อความ
   * ถ้ามี <InfoTip มากกว่า </InfoTip> แปลว่าข้อความนั้นอยู่ข้างในปุ่ม = ถูกซ่อน
   */
  const hidden = (file, text) => {
    const src = read(file);
    const i = src.indexOf(text);
    if (i < 0) return 'ไม่พบข้อความ';
    const before = src.slice(0, i);
    return (before.split('<InfoTip').length - 1) > (before.split('</InfoTip>').length - 1);
  };

  const MUST_SHOW = [
    ['components/trailer/TrailerPanels.jsx', 'ล้อพ่วงทับสิ่งกีดขวาง', 'คำเตือนล้อพ่วงทับก้อน'],
    ['components/trailer/TrailerPanels.jsx', 'มุมพับตอนนี้', 'มุมพับสด ๆ ตอนจำลอง'],
    ['components/trailer/TrailerPanels.jsx', 'รถกำลังหยุดหมุนอยู่กับที่', 'สถานะกำลังหยุดหมุน'],
    ['components/trailer/TrailerPanels.jsx', 'พ่วงพับเกินขีดจำกัด', 'จำนวนช่วงที่พ่วงพับ'],
    ['components/trailer/RowToolsSection.jsx', 'ออกนอกแนวที่วาดไกลสุด', 'ระยะที่ออกนอกแนว'],
    ['components/planner/StationSection.jsx', 'ตัดผ่านสิ่งกีดขวาง', 'ผลตรวจขาไป-กลับจุดจอด'],
    ['components/planner/MissionPlannerSection.jsx', 'จุดที่ส่งให้รถ', 'จำนวนจุดที่ส่งขึ้นรถ'],
    ['components/planner/MissionInfoSection.jsx', 'ระยะทางรวม', 'ระยะทางรวมของภารกิจ'],
    ['components/planner/PathSettingsSection.jsx', 'ล้อจะทับก้อน', 'คำเตือนระยะเผื่อไม่พอ'],
  ];
  MUST_SHOW.forEach(([file, text, what]) => {
    const r = hidden(file, text);
    ok(`${what} — ยังเห็นบนหน้า ไม่ได้ถูกซ่อน`, r === false,
      r === 'ไม่พบข้อความ' ? 'หาข้อความไม่เจอ (ถูกลบไปแล้ว?)' : 'ถูกย้ายเข้าปุ่ม !');
  });
}

// ---------------------------------------------------------------------------
head('5. แผงที่ผู้ช่วยแปลง — ต่อสายครบ');
{
  [
    ['components/planner/StationSection.jsx', 'จุดจอด'],
    ['components/planner/MissionPlannerSection.jsx', 'อัปโหลดภารกิจ'],
    ['components/planner/MissionInfoSection.jsx', 'ข้อมูลภารกิจ'],
    ['components/trailer/TrailerPanels.jsx', 'แผงพ่วงท้าย'],
    ['components/trailer/RowToolsSection.jsx', 'เครื่องมือแถว'],
  ].forEach(([file, name]) => {
    const c = code(file);
    ok(`${name} — ใช้ปุ่ม ! และ import ครบ`, /<InfoTip/.test(c) && /import InfoTip/.test(c));
  });
}

// ---------------------------------------------------------------------------
head('6. สไตล์');
{
  const css = fs.readFileSync(path.join('src', 'index.css'), 'utf8');
  ok('มีสไตล์ปุ่ม !', /\.infotip-btn\s*\{/.test(css));
  ok('มีสไตล์กล่องคำอธิบาย', /\.infotip-pop\s*\{/.test(css));
  ok('กล่องลอยเหนือทุกอย่าง', /\.infotip-pop\s*\{[^}]*z-index:\s*10000/.test(css));
  ok('มีสไตล์ของโหมดกางเต็ม', /\.infotip-always\s*\{/.test(css));
  /**
   * ขนาดต้องผูกกับตัวอักษรข้าง ๆ (em) ไม่ใช่พิกเซลตายตัว
   * แต่ละแผงใช้ขนาดตัวอักษรไม่เท่ากัน (0.62-0.78rem) ถ้าตรึงเป็นพิกเซล
   * วงจะใหญ่เกินตัวหนังสือในแผงที่ตัวเล็ก และดูไม่สมส่วน
   */
  ok('ขนาดปุ่มผูกกับตัวอักษรข้าง ๆ', /\.infotip-btn\s*\{[^}]*width:\s*1\.3em/.test(css));
  ok('วางกึ่งกลางกับตัวอักษร ไม่ห้อยใต้เส้นฐาน',
    /\.infotip-btn\s*\{[^}]*vertical-align:\s*middle/.test(css));
  /**
   * ไอคอนของ lucide เป็นวงกลมอยู่แล้ว ถ้าใส่กรอบวงกลมทับอีกชั้นจะเห็นเป็นวงซ้อนกันสองวง
   */
  /**
   * วงกลมต้องมีชั้นเดียว
   * ไอคอน info ของ lucide เป็นวงกลมมี i อยู่ข้างในอยู่แล้ว ถ้าเอามาใส่ในกรอบวงกลม
   * จะเห็นเป็นวงซ้อนกันสองวง  ข้างในจึงต้องเป็นตัวอักษรล้วน ไม่ใช่ไอคอน
   */
  ok('ปุ่มมีกรอบวงกลมชั้นเดียว', /\.infotip-btn\s*\{[^}]*border-radius:\s*50%/.test(css));
  ok('ข้างในเป็นตัวอักษร ! ไม่ใช่ไอคอนวงกลม',
    !/lucide-react/.test(code('components/common/InfoTip.jsx'))
    && /^\s*!$/m.test(read('components/common/InfoTip.jsx')));
}

console.log('');
console.log('==========================================================');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('==========================================================');
process.exit(fail > 0 ? 1 : 0);
