// ตรวจว่าไอคอนบนแผนที่ "หมุนแล้วไม่เคลื่อน"
//
//   npm run test:icons
//
// ที่มาของเทสต์นี้
// ---------------
// ไอคอนหมุนด้วย CSS transform: rotate() ซึ่งหมุนรอบ *จุดกึ่งกลาง* ของกล่องเสมอ
// ถ้าตั้ง iconAnchor ไว้ที่จุดอื่น พอหมุนแล้วจุดยึดจะเคลื่อนออกไปเอง
//
// เคยพลาดมาแล้ว: ไอคอนพ่วงตั้งจุดยึดไว้ที่หัวพ่วง (17,2) บนกล่อง 34×42
// ซึ่งห่างจากกึ่งกลาง 19 px  พอรถหันไปทางตะวันออก (หมุน 90°)
// ระยะ 19 px ที่เคยชี้ขึ้นกลายเป็นชี้ออกข้าง -> พ่วงไปโผล่ "ข้างรถ"

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { trailerIconSpec } from '../src/components/trailer/trailerIconSpec.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
let pass = 0;
const fails = [];
const ok = (n, c, e = '') => { if (c) pass++; else fails.push(`${n}${e ? ' — ' + e : ''}`); };

/** จุดยึดต้องอยู่กึ่งกลางกล่องพอดี ไม่งั้นหมุนแล้วเคลื่อน */
function anchorIsCentre(name, size, anchor) {
  const off = Math.hypot(anchor[0] - size[0] / 2, anchor[1] - size[1] / 2);
  console.log(`   ${name.padEnd(20)} กล่อง ${size[0]}×${size[1]} · จุดยึด (${anchor[0]},${anchor[1]}) · เยื้องจากกึ่งกลาง ${off.toFixed(1)} px`
    + (off >= 0.51 ? `  -> หมุน 90° แล้วเพี้ยนไปข้าง ${off.toFixed(0)} px` : ''));
  ok(`${name}: จุดยึดอยู่กึ่งกลาง`, off < 0.51, `เยื้อง ${off.toFixed(1)} px`);
}

console.log('\n=== จุดยึดไอคอนต้องตรงกับจุดหมุน ===');
const spec = trailerIconSpec(0);
anchorIsCentre('ไอคอนพ่วงท้าย', spec.iconSize, spec.iconAnchor);

// ไอคอนรถของเดิมพึ่ง Leaflet (ต้องมี DOM) จึงตรวจจากซอร์สแทนการเรียกจริง
{
  const src = fs.readFileSync(path.resolve(HERE, '../src/components/map/icons.jsx'), 'utf8');
  const found = [...src.matchAll(/iconSize:\s*\[(\d+),\s*(\d+)\][\s\S]{0,80}?iconAnchor:\s*\[(\d+),\s*(\d+)\]/g)];
  ok('อ่านไอคอนรถจากซอร์สได้', found.length >= 2, `เจอ ${found.length}`);
  found.forEach((m, i) => anchorIsCentre(`ไอคอนรถ #${i + 1}`, [+m[1], +m[2]], [+m[3], +m[4]]));
}

console.log('\n=== ไอคอนพ่วงหมุนตามทิศที่สั่ง ===');
for (const deg of [0, 45, 90, 180, 270]) {
  ok(`หมุน ${deg}°`, trailerIconSpec(deg).html.includes(`rotate(${deg}deg)`));
}
ok('เปลี่ยนสีเมื่อมุมพับเกินขีด', trailerIconSpec(0, true).html !== trailerIconSpec(0, false).html);

console.log('\n=== รูปพ่วงต้องวาดโดยให้เพลาอยู่กึ่งกลาง ===');
{
  const html = trailerIconSpec(0).html;
  ok('ใช้ viewBox 40×40 (กึ่งกลาง = 20,20)', html.includes('viewBox="0 0 40 40"'));
  ok('คานลากลากจากเพลา (20,20) ขึ้นไปข้างหน้า',
    html.includes('x1="20" y1="20"') && html.includes('y2="5"'));
  console.log('   คานลากเริ่มที่ (20,20) = กึ่งกลาง = ตำแหน่งเพลาพ่วง ✓');
}

console.log(`\n${'='.repeat(60)}`);
console.log(`ผ่าน ${pass} / ล้มเหลว ${fails.length}`);
fails.forEach((f) => console.log('   ✗ ' + f));
console.log('='.repeat(60) + '\n');
process.exit(fails.length ? 1 : 0);
