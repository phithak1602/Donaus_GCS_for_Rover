// ==========================================
// ตั้งค่า ESLint (flat config)
// ==========================================
//
// เขียนให้ตรงกับเวอร์ชันที่ติดตั้งจริงใน package.json (eslint 8.57 + react-hooks 5)
//
// เวอร์ชันก่อนหน้าเขียนด้วย API ของ eslint 9 (import จาก 'eslint/config' และ
// reactHooks.configs.flat) ซึ่งไม่มีในเวอร์ชันที่ติดตั้ง  `npm run lint` จึงพังมาตลอด
// แปลว่าโปรเจกต์นี้ไม่เคยถูกตรวจด้วย linter เลย
//
// ไฟล์นี้ใช้ได้กับทั้ง eslint 8 (ผ่านตัวห่อใน scripts/lint.mjs ที่เปิดโหมด flat ให้)
// และ eslint 9 ขึ้นไปที่ใช้ flat config เป็นค่าปริยายอยู่แล้ว

import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';

export default [
  { ignores: ['dist/**', 'node_modules/**'] },
  js.configs.recommended,
  {
    files: ['**/*.{js,jsx,mjs}'],
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      'no-unused-vars': ['warn', { args: 'none', varsIgnorePattern: '^_' }],
    },
  },
  {
    // ไฟล์ .jsx ต้องปิด no-unused-vars เพราะไม่ได้ลงปลั๊กอิน eslint-plugin-react
    // ตัวตรวจจึงมองไม่เห็นว่า JSX ใช้ตัวแปรที่ import มา (เป็นผลบวกลวงล้วน ๆ)
    files: ['**/*.jsx'],
    rules: { 'no-unused-vars': 'off' },
  },
  {
    // ไฟล์ทดสอบรันด้วย node และแยกวิเคราะห์ไฟล์ .waypoints ที่คั่นด้วยแท็บ
    files: ['tests/**/*.mjs'],
    rules: { 'no-control-regex': 'off' },
  },
];
