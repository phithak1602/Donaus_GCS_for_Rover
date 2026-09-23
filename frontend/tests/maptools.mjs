// ==========================================
// เครื่องมือแผนที่: รหัสในแถบเครื่องมือต้องตรงกับที่ตัววาดรอไว้
// ==========================================
//
// บั๊กที่เคยเกิด
// ------------
// แถบเครื่องมือตั้งรหัสรูปแบบการวาดเป็น 'free' เพราะอ่านแล้วเข้าใจง่ายกว่า
// แต่ตัววาด (useShapeDrawing) เช็ค `polygonType === 'polygon'` ตอนปิดรูป
//
// ผลคือพอผู้ใช้กดเลือก "วาดอิสระ" ค่าจะกลายเป็น 'free' แล้ว
//   · คลิกบนแผนที่ยังเก็บจุดได้ปกติ (เห็นเส้นร่าง)
//   · แต่กด "ยืนยัน / จบการวาด" แล้วไม่มีอะไรเกิดขึ้นเลย
//   · ไม่มี error ไม่มีคำเตือน — เงียบสนิท
// กลายเป็นอาการ "ใช้เครื่องมือพื้นที่แล้ววาดไม่ได้"
//
// ชุดนี้จับคู่รหัสระหว่างสองไฟล์โดยตรง ไม่ต้องเปิดเบราว์เซอร์

import fs from 'node:fs';
import path from 'node:path';

let pass = 0;
let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`  ผ่าน  ${name}`); }
  else { fail += 1; console.log(`  ล้มเหลว  ${name} ${detail}`); }
};
const head = (s) => console.log(`\n--- ${s} ---`);

const read = (p) => fs.readFileSync(path.join('src', p), 'utf8');
const toolbar = read('components/map/MapToolbar.jsx');
const drawing = read('hooks/useShapeDrawing.js');
const controls = read('components/map/MapControls.jsx');
const planner = read('pages/PlannerPage.jsx');
const css = read('index.css');
const hud = read('components/map/DrawHud.jsx');

console.log('==========================================================');
console.log('  เครื่องมือแผนที่');
console.log('==========================================================');

// ===========================================================================
head('1. รหัสรูปแบบการวาดต้องตรงกันสองฝั่ง');
// ===========================================================================
{
  const shapeIds = [...toolbar.matchAll(/\{\s*id:\s*'([a-z]+)',\s*label:\s*'(?:วาดอิสระ|สี่เหลี่ยม|วงกลม)'/g)]
    .map((m) => m[1]);
  console.log(`     รหัสในแถบเครื่องมือ: ${shapeIds.join(' · ')}`);
  ok('แถบเครื่องมือมีรูปแบบครบสามแบบ', shapeIds.length === 3, shapeIds.join(','));

  // ค่าที่ตัววาดยอมรับจริง
  const accepted = new Set();
  if (/polygonType === 'polygon'/.test(drawing)) accepted.add('polygon');
  [...drawing.matchAll(/activeType === '([a-z]+)'/g)].forEach((m) => accepted.add(m[1]));
  console.log(`     รหัสที่ตัววาดรู้จัก : ${[...accepted].join(' · ')}`);

  shapeIds.forEach((id) => {
    ok(`รูปแบบ "${id}" ตัววาดรู้จัก`, accepted.has(id),
      `ตัววาดรู้จักแค่ ${[...accepted].join(', ')}`);
  });

  ok('ไม่มีรหัส "free" หลงเหลือ (เคยทำให้ปิดรูปไม่ได้)',
    !/id:\s*'free'/.test(toolbar));
  ok('ค่าเริ่มต้นของ polygonType ตรงกับรหัสในแถบเครื่องมือ',
    shapeIds.includes((drawing.match(/useState\('([a-z]+)'\);\s*\/\/?/) || [])[1]
      || (drawing.match(/const \[polygonType, setPolygonType\] = useState\('([a-z]+)'\)/) || [])[1]),
    (drawing.match(/const \[polygonType, setPolygonType\] = useState\('([a-z]+)'\)/) || [])[1]);
  ok('ค่าเริ่มต้นของ obstacleType ตรงกับรหัสในแถบเครื่องมือ',
    shapeIds.includes((drawing.match(/const \[obstacleType, setObstacleType\] = useState\('([a-z]+)'\)/) || [])[1]),
    (drawing.match(/const \[obstacleType, setObstacleType\] = useState\('([a-z]+)'\)/) || [])[1]);
}

// ===========================================================================
head('2. รหัสเครื่องมือต้องตรงกับที่หน้าวางแผนใช้');
// ===========================================================================
{
  const toolIds = [...toolbar.matchAll(/\{\s*id:\s*'([a-z]+)',\s*label:\s*'[^']+',\s*icon:\s*\w+,\s*lock:/g)]
    .map((m) => m[1]);
  console.log(`     รหัสเครื่องมือ: ${toolIds.join(' · ')}`);
  ok('มีเครื่องมือครบเจ็ดอย่าง', toolIds.length === 7, toolIds.join(','));

  // รหัสที่โค้ดส่วนอื่นเทียบจริง
  const used = new Set(
    [...(`${planner}${drawing}${controls}`).matchAll(/toolMode (?:===|!==) '([a-z]+)'/g)].map((m) => m[1])
  );
  console.log(`     รหัสที่โค้ดอื่นเทียบ: ${[...used].join(' · ')}`);
  used.forEach((id) => {
    ok(`โค้ดเทียบ '${id}' -> มีในแถบเครื่องมือจริง`, toolIds.includes(id));
  });
  ok("ค่าเริ่มต้นของ toolMode คือ 'pan'",
    /const \[toolMode, setToolMode\] = useState\('pan'\)/.test(drawing));
}

// ===========================================================================
head('3. ล็อกแผนที่เฉพาะตอนวาดเท่านั้น');
// ===========================================================================
{
  /**
   * เดิมล็อกทุกโหมดที่ไม่ใช่ 'pan' ทำให้โหมดแก้ไขกับปรับแผนที่
   * เลื่อน/ซูมไม่ได้เลย ทั้งที่สองโหมดนั้นต้องเลื่อนไปดูจุดอื่นตลอด
   */
  ok('ไม่ได้ล็อกทุกโหมดที่ไม่ใช่ pan อีกแล้ว',
    !/toolMode !== 'pan'\)\s*;/.test(controls.replace(/\s+/g, ' ')) || /DRAW_TOOLS/.test(controls));
  ok('ระบุชัดเจนว่าเครื่องมือไหนต้องล็อก', /DRAW_TOOLS/.test(controls));
  const drawTools = (controls.match(/const DRAW_TOOLS = \[([^\]]+)\]/) || [])[1] || '';
  ['line', 'polygon', 'obstacle'].forEach((id) => {
    ok(`เครื่องมือ '${id}' ต้องล็อกแผนที่`, drawTools.includes(`'${id}'`), drawTools);
  });
  /**
   * จุดจอดคลิกครั้งเดียวจบ จึงต้องเลื่อนแผนที่ได้ระหว่างเลือกตำแหน่ง
   * (ที่จอดมักอยู่นอกจอ ถ้าล็อกไว้จะเลื่อนไปหาไม่ได้เลย)
   */
  ['edit', 'warp', 'pan', 'station'].forEach((id) => {
    ok(`เครื่องมือ '${id}' ต้องเลื่อนแผนที่ได้`, !drawTools.includes(`'${id}'`), drawTools);
  });
  // แถบเครื่องมือส่ง lock มาให้ตรงกับที่ MapControls คิดเอง
  const locked = [...toolbar.matchAll(/id: '([a-z]+)',[^}]*lock: (true|false)/g)]
    .filter((m) => m[2] === 'true').map((m) => m[1]);
  ok('แถบเครื่องมือส่ง lock=true ให้เครื่องมือวาดเท่านั้น',
    locked.sort().join(',') === 'line,obstacle,polygon', locked.join(','));
}

// ===========================================================================
head('4. หน้าวางแผนต่อสายให้แถบเครื่องมือครบทุกเส้น');
// ===========================================================================
{
  const required = [
    'toolMode', 'setToolMode', 'polygonType', 'setPolygonType',
    'obstacleType', 'setObstacleType', 'setIsMapLocked',
    'selectedShape', 'setSelectedShape', 'onDeleteShape', 'onResetOffset',
    // จุดจอด — ปุ่มลัดในแผงย่อยของเครื่องมือจุดจอด
    'station', 'onUseRoverAsStation', 'onClearStation',
  ];
  const block = planner.slice(planner.indexOf('<MapToolbar'), planner.indexOf('/>', planner.indexOf('<MapToolbar')));
  required.forEach((prop) => {
    ok(`ส่ง ${prop} ให้แถบเครื่องมือ`, block.includes(`${prop}=`));
  });
  // และแถบเครื่องมือรับครบทุกตัวที่ตัวเองใช้
  const declared = (toolbar.match(/export function MapToolbar\(\{([\s\S]*?)\}\)/) || [])[1] || '';
  required.forEach((prop) => {
    ok(`แถบเครื่องมือรับ ${prop}`, declared.includes(prop));
  });
}

// ===========================================================================
head('5. แถบเครื่องมือต้องอยู่บรรทัดเดียว');
// ===========================================================================
{
  /**
   * บั๊กที่เคยเกิด
   *
   * .maptool-bar ตั้ง flex-wrap: wrap คู่กับ max-width 560px  พอเพิ่มเครื่องมือ
   * "จุดจอด" เข้าไปเป็นเจ็ดตัว ความกว้างรวมทะลุ 560 ปุ่มสุดท้ายจึงตกไปบรรทัดล่าง
   * กลายเป็นแถบสองชั้นที่กินพื้นที่แผนที่เป็นสองเท่าโดยไม่ได้อะไรเพิ่ม
   */
  const bar = (css.match(/\.maptool-bar \{([\s\S]*?)\}/) || [])[1] || '';
  ok('แถบเครื่องมือห้ามตัดขึ้นบรรทัดใหม่', /flex-wrap:\s*nowrap/.test(bar));
  ok('ไม่ตรึงความกว้างเป็นพิกเซลตายตัว (เพิ่มเครื่องมือแล้วไม่พังเอง)',
    !/max-width:\s*min\(\s*\d+px/.test(bar));
  ok('มีทางหนีถ้าจอแคบจริง ๆ (เลื่อนแนวนอนได้)', /overflow-x:\s*auto/.test(bar));
  ok('ยังมีกฎซ่อนชื่อเครื่องมือตอนจอแคบ', /\.maptool-label \{ display: none; \}/.test(css));

  /** ปุ่มต้องเล็กพอที่เจ็ดเครื่องมือจะอยู่บรรทัดเดียวได้ */
  const btn = (css.match(/\.maptool-btn,\s*\n\.maptool-toggle \{([\s\S]*?)\}/) || [])[1] || '';
  const minH = Number((btn.match(/min-height:\s*(\d+)px/) || [])[1] || 0);
  ok('ปุ่มสูงไม่เกิน 32px', minH > 0 && minH <= 32, `${minH}px`);
  const fs2 = Number((btn.match(/font-size:\s*([\d.]+)rem/) || [])[1] || 0);
  ok('ตัวอักษรไม่เกิน 0.7rem', fs2 > 0 && fs2 <= 0.7, `${fs2}rem`);
}

// ===========================================================================
head('6. กล่องระหว่างวาดต้องอยู่ข้างแถบเครื่องมือ ไม่ใช่ในแผงข้างหรือบนแผนที่');
// ===========================================================================
{
  ok('หน้าวางแผนเรียกใช้ DrawHud', /<DrawHud/.test(planner));
  ok('ไม่มีกล่อง "กำลังวาด" ค้างอยู่ในแผงข้างแล้ว',
    !/panel-section-title[\s\S]{0,140}กำลังวาด/.test(planner));

  /**
   * กล่องต้องอยู่ข้างแถบเครื่องมือ ไม่ลอยอยู่บนแผนที่
   *
   * เคยให้เกาะกับจุดที่เพิ่งคลิก ซึ่งกดง่ายจริงแต่ไปบังพื้นที่ที่กำลังลากเส้นอยู่
   * พอย้ายมาอยู่ในแถวใต้แถบเครื่องมือแล้ว มันอยู่นอก MapContainer จึงไม่ต้อง
   * กันคลิกไม่ให้ตกไปที่แผนที่ และไม่ต้องคำนวณตำแหน่งเองอีกต่อไป
   */
  ok('แถบเครื่องมือมีช่องวางกล่องเสริม', /extra = null/.test(toolbar)
    && /\{extra\}/.test(toolbar));
  ok('มีแถวสำหรับวางแผงย่อยกับกล่องเสริมเรียงข้างกัน',
    /className="maptool-row"/.test(toolbar) && /\.maptool-row \{/.test(css));
  ok('หน้าวางแผนส่งกล่องเข้าช่องเสริมของแถบเครื่องมือ', /extra=\{draw\.isDrawing/.test(planner));
  ok('กล่องไม่ผูกกับแผนที่แล้ว (ไม่ใช้ leaflet)',
    !/react-leaflet/.test(hud) && !/useMap/.test(hud));
  ok('กล่องไม่ได้กำหนดตำแหน่งลอยเอง',
    !/\.draw-hud \{[^}]*position:\s*absolute/.test(css));
  ok('ปุ่มยืนยันปิดได้เมื่อยังวาดไม่ครบ', /disabled=\{!canFinish\}/.test(hud));
  ok('รองรับ Enter กับ Esc', /'Enter'/.test(hud) && /'Escape'/.test(hud));

  /** เงื่อนไขปุ่มยืนยันต้องตรงกับ finishDrawing ไม่งั้นกดแล้วงานหายเงียบ ๆ */
  ok('หน้าวางแผนส่งเงื่อนไข canFinish ให้กล่อง', /canFinish=\{/.test(planner));
}

console.log('\n==========================================================');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('==========================================================');
process.exit(fail ? 1 : 0);
