// ตัวห่อสำหรับสั่ง ESLint
//
// eslint 8.57 ที่ติดตั้งอยู่ยังใช้ .eslintrc เป็นค่าปริยาย ต้องตั้ง ESLINT_USE_FLAT_CONFIG
// ถึงจะอ่าน eslint.config.js  การตั้ง env var หน้าคำสั่งใน package.json ใช้ไม่ได้บน
// Windows (cmd แปลไม่ออก) จึงตั้งผ่าน node แล้วค่อยเรียก eslint แทน
// พอวันไหนอัปเป็น eslint 9 ตัวแปรนี้จะกลายเป็นไม่มีผล ไฟล์นี้ก็ยังทำงานได้เหมือนเดิม
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const r = spawnSync('npx', ['eslint', ...(args.length ? args : ['src', 'tests'])], {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, ESLINT_USE_FLAT_CONFIG: 'true' },
});
process.exit(r.status ?? 1);
