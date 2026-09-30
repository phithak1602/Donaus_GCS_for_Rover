// ตรวจว่าทุกคอมโพเนนต์ที่ถูกใช้ในหน้าเว็บ "มีที่มา" จริง
//
// ทำไมต้องมีชุดนี้
// --------------
// เจอของจริงตอนเพิ่มปุ่ม ! : ไฟล์หนึ่งใช้ <InfoTip /> แต่ลืม import
//   * eslint ไม่ฟ้อง เพราะโปรเจกต์นี้ไม่ได้ติดตั้ง eslint-plugin-react
//     (กฎ react/jsx-no-undef อยู่ในปลั๊กอินนั้น)
//   * vite build ก็ผ่าน เพราะ JSX แปลงเป็นโค้ดได้ตามปกติ
// พังตอน "เปิดแผงนั้นบนหน้าเว็บจริง" เท่านั้น — ซึ่งคือตอนที่ผู้ใช้เจอ
//
// ชุดนี้จึงไล่อ่านไฟล์ .jsx ทุกไฟล์ แล้วเทียบชื่อที่ถูกใช้เป็นแท็กกับชื่อที่มีที่มา
import fs from 'node:fs';
import path from 'node:path';

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  ผ่าน  ${name}`); }
  else { fail += 1; console.log(`  ล้มเหลว  ${name}${extra ? ` — ${extra}` : ''}`); }
};

/** ไฟล์ .jsx ทั้งหมดใต้ src */
function jsxFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) jsxFiles(p, out);
    else if (e.name.endsWith('.jsx')) out.push(p);
  }
  return out;
}

/**
 * ตัดคอมเมนต์ออก ไม่งั้นตัวอย่างโค้ดในคอมเมนต์จะถูกนับว่า "ใช้จริง"
 *
 * ห้ามตัดข้อความในเครื่องหมายคำพูดทิ้งตรงนี้ — เคยทำแล้วพาธของ import
 * (ซึ่งอยู่ในเครื่องหมายคำพูด) หายไปด้วย ตัวตรวจเลยอ่าน import ไม่เจอสักอัน
 * แล้วฟ้องว่าคอมโพเนนต์ทั้งโปรเจกต์ 222 จุดไม่มีที่มา
 */
const strip = (s) => s
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

/** ชื่อที่ "มีที่มา" ในไฟล์นี้ — import มา หรือประกาศไว้เอง */
function definedNames(src) {
  const names = new Set();
  // import X, { A as B, C } from '...'
  for (const m of src.matchAll(/import\s+([^'"]+?)\s+from\s+['"][^'"]+['"]/g)) {
    const clause = m[1];
    const def = clause.match(/^\s*([A-Za-z_$][\w$]*)\s*(?:,|$)/);
    if (def) names.add(def[1]);
    const braces = clause.match(/\{([^}]*)\}/);
    if (braces) {
      braces[1].split(',').forEach((piece) => {
        const t = piece.trim();
        if (!t) return;
        const as = t.split(/\s+as\s+/);
        names.add((as[1] || as[0]).trim());
      });
    }
    const ns = clause.match(/\*\s+as\s+([A-Za-z_$][\w$]*)/);
    if (ns) names.add(ns[1]);
  }
  // function X() / const X = / class X
  for (const m of src.matchAll(/(?:function|class)\s+([A-Z][\w$]*)/g)) names.add(m[1]);
  for (const m of src.matchAll(/(?:const|let|var)\s+([A-Z][\w$]*)\s*=/g)) names.add(m[1]);
  /**
   * ดึงชื่อจากการแตกออบเจกต์แบบเปลี่ยนชื่อ เช่น ({ id, label, icon: Icon }) => ...
   * ซึ่งใช้กันทั่วไปเวลา map รายการเมนู/เครื่องมือออกมาเป็นปุ่ม
   */
  for (const m of src.matchAll(/:\s*([A-Z][\w$]*)\s*[,}]/g)) names.add(m[1]);
  return names;
}

/** ชื่อคอมโพเนนต์ที่ถูกใช้เป็นแท็ก <X ...> (ข้ามแท็ก html ตัวเล็ก และ <X.Y>) */
function usedTags(src) {
  const used = new Map();
  for (const m of src.matchAll(/<([A-Z][\w$]*)(?=[\s/>])/g)) {
    const line = src.slice(0, m.index).split('\n').length;
    if (!used.has(m[1])) used.set(m[1], line);
  }
  return used;
}

console.log('==========================================================');
console.log('คอมโพเนนต์ที่ใช้ในหน้าเว็บต้องมีที่มาครบ');
console.log('==========================================================');
console.log('');

const files = jsxFiles('src');
console.log(`ไฟล์ .jsx ทั้งหมด ${files.length} ไฟล์`);

const problems = [];
files.forEach((f) => {
  const src = strip(fs.readFileSync(f, 'utf8'));
  const defined = definedNames(src);
  usedTags(src).forEach((line, tag) => {
    // React.Fragment ย่อ <> </> ไม่เข้าเงื่อนไขนี้อยู่แล้ว
    if (!defined.has(tag)) problems.push(`${f}:${line} ใช้ <${tag}> แต่ไม่มี import หรือประกาศไว้`);
  });
});

problems.forEach((p) => console.log(`     ${p}`));
ok('ทุกแท็กคอมโพเนนต์มี import หรือประกาศไว้ครบ', problems.length === 0,
  `${problems.length} จุด`);

// ตัวตรวจเองต้องจับของผิดได้จริง ไม่ใช่ผ่านเพราะมองไม่เห็นอะไรเลย
{
  const broken = strip("import React from 'react';\nexport const A = () => <Missing x={1} />;");
  const d = definedNames(broken);
  ok('ตัวตรวจจับกรณีลืม import ได้จริง', usedTags(broken).has('Missing') && !d.has('Missing'));
  const fine = strip("import Foo from './Foo';\nconst Bar = () => <Foo />;");
  ok('ตัวตรวจไม่ฟ้องผิดเมื่อ import ครบ', definedNames(fine).has('Foo'));
  const aliased = strip("import { X as Y } from './m';\nconst Z = () => <Y />;");
  ok('รองรับการ import แบบเปลี่ยนชื่อ (as)', definedNames(aliased).has('Y'));
}

console.log('');
console.log('==========================================================');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('==========================================================');
process.exit(fail > 0 ? 1 : 0);
