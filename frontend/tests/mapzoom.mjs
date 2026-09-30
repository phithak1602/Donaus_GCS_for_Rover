// ทดสอบการซูมแผนที่แบบละเอียด (lib/mapZoom.js)
//
// สิ่งที่ผู้ใช้ขอ: "ใช้ scroll อย่างเดียวยังไม่ละเอียดพอ อยากเลือกระยะซูมแบบละเอียดได้"
//
// สัญญาที่ต้องเชื่อถือได้
//   1. กด + − แล้วได้ระดับตามก้าวที่เลือกจริง ไม่ปัดไปคนละค่ากับที่เขียนบนปุ่ม
//   2. ไม่หลุดช่วงที่แผนที่รับได้
//   3. ตัวเลขที่โชว์ให้ผู้ใช้ (ระดับ · ความกว้างที่เห็น) ต้องตรงกับความจริง
import fs from 'node:fs';
import path from 'node:path';

import {
  ZOOM_MIN, ZOOM_MAX, ZOOM_SNAP, ZOOM_STEPS,
  snapZoom, nextZoom, formatZoom, metersAcross, formatAcross,
} from '../src/lib/mapZoom.js';

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  ผ่าน  ${name}`); }
  else { fail += 1; console.log(`  ล้มเหลว  ${name}${extra ? ` — ${extra}` : ''}`); }
};
const head = (t) => { console.log(''); console.log(`--- ${t} ---`); };
const code = (p) => fs.readFileSync(path.join('src', p), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '');

console.log('==========================================================');
console.log('ซูมแผนที่แบบละเอียด');
console.log('==========================================================');

// ---------------------------------------------------------------------------
head('1. ก้าวการซูมต้องตรงกับที่เขียนบนปุ่ม');
{
  ZOOM_STEPS.forEach((step) => {
    const up = nextZoom(18, step, 1);
    const down = nextZoom(18, step, -1);
    ok(`ก้าว ${step}: กด + ได้ ${up}`, Math.abs(up - (18 + step)) < 1e-9, `${up}`);
    ok(`ก้าว ${step}: กด − ได้ ${down}`, Math.abs(down - (18 - step)) < 1e-9, `${down}`);
    /**
     * ทุกก้าวต้องหารด้วยความละเอียดของแผนที่ลงตัว
     * ไม่งั้น Leaflet จะปัดไปอีกค่า แล้วกด + สิบครั้งจะไม่ได้ 10 ก้าวพอดี
     */
    ok(`ก้าว ${step} หารด้วยความละเอียดแผนที่ลงตัว`,
      Math.abs(Math.round(step / ZOOM_SNAP) * ZOOM_SNAP - step) < 1e-9);
  });

  // กดซ้ำ ๆ แล้วต้องไม่เพี้ยนสะสม
  let z = 18;
  for (let i = 0; i < 10; i += 1) z = nextZoom(z, 0.1, 1);
  ok('กด + ก้าว 0.1 สิบครั้ง ได้ 19 พอดี (ไม่เพี้ยนสะสม)', Math.abs(z - 19) < 1e-9, `${z}`);
}

// ---------------------------------------------------------------------------
head('2. ไม่หลุดช่วงที่แผนที่รับได้');
{
  ok('เกินสูงสุดแล้วหยุดที่สูงสุด', nextZoom(ZOOM_MAX, 1, 1) === ZOOM_MAX);
  ok('ต่ำกว่าต่ำสุดแล้วหยุดที่ต่ำสุด', nextZoom(ZOOM_MIN, 1, -1) === ZOOM_MIN);
  ok('ค่าเกินช่วงถูกดึงกลับ', snapZoom(99) === ZOOM_MAX && snapZoom(-5) === ZOOM_MIN);
  ok('ค่าเพี้ยนไม่พัง', snapZoom(NaN) === ZOOM_MIN && snapZoom(undefined) === ZOOM_MIN);
  ok('ปัดลงล็อกความละเอียด', snapZoom(18.123) === 18.1 && snapZoom(18.13) === 18.15,
    `${snapZoom(18.123)} · ${snapZoom(18.13)}`);
}

// ---------------------------------------------------------------------------
head('3. ตัวเลขที่โชว์ให้ผู้ใช้');
{
  ok('ตัดศูนย์ท้ายทิ้ง', formatZoom(18.5) === '18.5' && formatZoom(19) === '19');
  ok('ค่าเพี้ยนโชว์ขีด', formatZoom(NaN) === '—');

  /**
   * ความกว้างที่เห็นบนจอ — ตรวจกับค่าที่คำนวณมือได้
   * ที่ละติจูด 18.8° ซูม 18 จอกว้าง 1360 px ได้ 769 ม.
   * (156543.03392 x cos(18.8°) / 2^18 x 1360 = 768.8)
   */
  const w18 = metersAcross(18, 1360, 18.8);
  ok('ซูม 18 จอ 1360px เห็นกว้าง 769 ม.', Math.abs(w18 - 769) < 2, `${w18.toFixed(0)} ม.`);
  const w19 = metersAcross(19, 1360, 18.8);
  ok('ขึ้นหนึ่งระดับ = แคบลงครึ่งหนึ่ง', Math.abs(w18 / w19 - 2) < 0.001,
    `${w18.toFixed(0)} -> ${w19.toFixed(0)}`);
  const wHalf = metersAcross(18.5, 1360, 18.8);
  ok('ครึ่งระดับอยู่ระหว่างกลางจริง', wHalf < w18 && wHalf > w19,
    `${w19.toFixed(0)} < ${wHalf.toFixed(0)} < ${w18.toFixed(0)}`);

  ok('หน่วยกิโลเมตรเมื่อกว้างมาก', formatAcross(2500) === '2.5 กม.');
  ok('หน่วยเมตรเมื่อกว้างปานกลาง', formatAcross(769) === '769 ม.');
  ok('ทศนิยมเมื่อแคบมาก', formatAcross(38.4) === '38.4 ม.');
  ok('ค่าเพี้ยนคืนข้อความว่าง', formatAcross(NaN) === '' && formatAcross(0) === '');
  ok('ขนาดจอไม่ถูกต้องคืน null', metersAcross(18, 0) === null);
}

// ---------------------------------------------------------------------------
head('4. ต่อสายเข้าหน้าเว็บครบ (ทั้งหน้าวางแผน · โหมดพ่วง · หน้าสถานะ)');
{
  const ctrl = code('components/map/MapControls.jsx');
  ok('มีปุ่มซูมละเอียด', /export function MapZoomControl/.test(ctrl));
  ok('ปุ่ม + − ใช้ก้าวที่เลือก', /nextZoom\(map\.getZoom\(\), step, dir\)/.test(ctrl));
  ok('มีแถบเลื่อนเลือกระดับตรง ๆ', /type="range"/.test(ctrl) && /map\.setZoom\(snapZoom\(/.test(ctrl));
  ok('บอกความกว้างที่เห็นเป็นเมตร', /metersAcross\(/.test(ctrl));
  ok('อัปเดตเลขตามการซูมของแผนที่', /useMapEvents\(\{\s*zoom:/.test(ctrl));

  const planner = code('pages/PlannerPage.jsx');
  ok('หน้าวางแผนเปิดซูมเศษส่วน', /zoomSnap=\{ZOOM_SNAP\}/.test(planner));
  ok('หน้าวางแผนหมุนลูกกลิ้งละเอียดขึ้น', /wheelPxPerZoomLevel=\{140\}/.test(planner));
  ok('หน้าวางแผนมีปุ่มซูม', /<MapZoomControl \/>/.test(planner));

  const status = code('pages/StatusPage.jsx');
  ok('หน้าสถานะเปิดซูมเศษส่วนด้วย', /zoomSnap=\{ZOOM_SNAP\}/.test(status));
  ok('หน้าสถานะมีปุ่มซูม', /<MapZoomControl \/>/.test(status));

  // หน้าโหมดพ่วงเรียกหน้าวางแผนตัวเดียวกัน จึงได้ไปด้วยอัตโนมัติ
  ok('หน้าโหมดพ่วงใช้แผนที่ตัวเดียวกับหน้าวางแผน',
    /<PlannerPage/.test(code('pages/TrailerPlannerPage.jsx')));

  const css = fs.readFileSync(path.join('src', 'index.css'), 'utf8');
  ok('มีสไตล์ของปุ่มซูม', /\.zoom-ctrl\s*\{/.test(css));
  ok('มีสไตล์ของเม็ดเล็กตอนเก็บ', /\.zoom-pill\s*\{/.test(css));
  /**
   * ต้องอยู่ "ขวาของปุ่มตำแหน่งรถ" ไม่ใช่ทับกัน
   * ปุ่มตำแหน่งรถอยู่ left 24px กว้าง 48px จึงต้องเริ่มที่ 82px (เผื่อช่องไฟ 10px)
   */
  ok('กล่องซูมอยู่ขวาของปุ่มตำแหน่งรถ แถวเดียวกัน',
    /\.zoom-pill,[\s\S]*?\.zoom-ctrl\s*\{[^}]*bottom:\s*24px[^}]*left:\s*82px/.test(css));

  ok('เก็บ/กางได้', /const \[open, setOpen\] = useState\(loadOpen\)/.test(ctrl));
  ok('ค่าเริ่มต้นคือเก็บไว้ ไม่เกะกะแผนที่', /localStorage\.getItem\(ZOOM_OPEN_KEY\) === '1'/.test(ctrl));
  ok('จำสถานะไว้ให้ครั้งต่อไป', /saveOpen/.test(ctrl));
  ok('ตอนเก็บยังเห็นระดับซูมปัจจุบัน', /className="zoom-pill"/.test(ctrl) && /formatZoom\(zoom\)/.test(ctrl));
}

console.log('');
console.log('==========================================================');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('==========================================================');
process.exit(fail > 0 ? 1 : 0);
