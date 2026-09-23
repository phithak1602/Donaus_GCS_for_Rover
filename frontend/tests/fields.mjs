// ==========================================
// แปลงจริงที่ชุดทดสอบใช้
// ==========================================
//
// ทำไมต้องมีไฟล์นี้
// ---------------
// เดิมชุดทดสอบอ่านไฟล์ภารกิจตรงจาก backend/missions ซึ่งเป็นโฟลเดอร์ที่
// ผู้ใช้ลบ/เปลี่ยนชื่อได้ตลอดจากในแอป  พอลบภารกิจทิ้งไปหนึ่งไฟล์
// ชุดทดสอบห้าชุดพังทันทีด้วย ENOENT ทั้งที่โค้ดไม่ได้ผิดอะไรเลย
//
// จึงคัดลอกแปลงที่ใช้ทดสอบมาเก็บไว้ใน tests/fixtures/missions
// ชุดทดสอบอ่านจากตรงนั้นก่อนเสมอ แล้วค่อยมองหาในโฟลเดอร์ของผู้ใช้
// (ยังอ่านของผู้ใช้อยู่ เพื่อให้แปลงใหม่ ๆ ที่วาดเพิ่มถูกเอามาทดสอบด้วย)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * หาที่ตั้งจากสองทาง เพราะบางชุดถูก esbuild รวมร่างก่อนรัน
 *
 * ชุดที่ผ่าน esbuild จะถูกเขียนลง node_modules/.cache แล้วค่อยรัน
 * import.meta.url จึงชี้ไปที่นั่น ไม่ใช่โฟลเดอร์ tests จริง
 * เลยต้องเผื่อ cwd ไว้ด้วย (npm run รันจากโฟลเดอร์ frontend เสมอ)
 */
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOTS = [HERE, path.resolve(process.cwd(), 'tests')];

const firstDir = (rel) => {
  for (const r of ROOTS) {
    const d = path.resolve(r, rel);
    try { if (fs.statSync(d).isDirectory()) return d; } catch (e) { /* ลองที่ถัดไป */ }
  }
  return path.resolve(ROOTS[0], rel);
};

/** แปลงตัวอย่างที่เก็บไว้ในโปรเจกต์ — ไม่มีวันหาย */
export const FIXTURES = firstDir('fixtures/missions');

/** แปลงของผู้ใช้ที่แอปบันทึกไว้ — มีบ้างไม่มีบ้าง */
export const USER_MISSIONS = firstDir('../../backend/missions');

/** โฟลเดอร์ที่มีอยู่จริง เรียงตามลำดับที่ควรมองหา */
export function missionDirs() {
  return [FIXTURES, USER_MISSIONS].filter((d) => {
    try { return fs.statSync(d).isDirectory(); } catch (e) { return false; }
  });
}

/** อ่านแปลงตามชื่อไฟล์ — โยน error พร้อมบอกที่ที่หาแล้ว ถ้าไม่เจอจริง ๆ */
export function readField(name) {
  for (const dir of missionDirs()) {
    const p = path.join(dir, name);
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
  }
  throw new Error(`หาไฟล์แปลง "${name}" ไม่เจอใน ${missionDirs().join(' หรือ ')}`);
}

/**
 * แปลงทั้งหมดที่ใช้ทดสอบได้ (มีกรอบพื้นที่อย่างน้อย 3 มุม)
 *
 * ชื่อซ้ำกันสองโฟลเดอร์ให้ถือเอาของ fixtures เป็นหลัก จะได้ไม่วัดซ้ำ
 */
export function allFields() {
  const seen = new Set();
  const out = [];
  for (const dir of missionDirs()) {
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch (e) { continue; }
    for (const f of files) {
      if (seen.has(f)) continue;
      seen.add(f);
      let d;
      try { d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { continue; }
      if (!d || !Array.isArray(d.savedPolygon) || d.savedPolygon.length < 3) continue;
      out.push({ name: f, dir, data: d });
    }
  }
  return out;
}

export default { FIXTURES, USER_MISSIONS, missionDirs, readField, allFields };
