// ==========================================
// ธีมของหน้าเว็บ — สว่าง / มืด
// ==========================================
//
// เปลี่ยนได้ที่เดียวคือ ตั้งค่า › การแสดงผล (ไม่มีปุ่มลัดที่แถบบน)
//
// วิธีทำงาน
// --------
//   · ตั้ง data-theme บน <html> แล้ว CSS (index.css) เปลี่ยนชุดสีให้เองทั้งแอป
//   · จำค่าไว้ใน localStorage ครั้งหน้าที่เปิดจะได้ธีมเดิม
//   · index.html ตั้งค่า data-theme ให้ก่อน React วาด จอจึงไม่กระพริบตอนเปิด
//     (ชื่อคีย์และค่าปริยายต้องตรงกับสคริปต์ใน index.html)
//
// ใช้ตัวกระจายข่าวเองเหมือน useHelpMode เพราะ storage event ของเบราว์เซอร์
// ไม่ยิงให้แท็บที่เขียนเอง เปลี่ยนจากหน้าตั้งค่าแล้วที่อื่นต้องรู้ทันที

import { useEffect, useState } from 'react';

export const THEME_KEY = 'gcs.theme';
export const THEMES = ['light', 'dark'];
const DEFAULT_THEME = 'light';
const listeners = new Set();

export const readTheme = () => {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return THEMES.includes(v) ? v : DEFAULT_THEME;
  } catch (e) {
    return DEFAULT_THEME;
  }
};

/** ใส่ธีมลงหน้าเว็บจริง (ใช้ตอนเปลี่ยนค่า และตอนเปิดแอป) */
export function applyTheme(theme) {
  if (typeof document === 'undefined') return;
  const t = THEMES.includes(theme) ? theme : DEFAULT_THEME;
  document.documentElement.setAttribute('data-theme', t);
  // แถบสถานะของเบราว์เซอร์มือถือให้สีเดียวกับแถบบนของแอป
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', t === 'dark' ? '#161618' : '#F9F9FB');
}

/** เปลี่ยนธีม จำไว้ แล้วบอกทุกที่ที่กำลังใช้ค่านี้อยู่ */
export function setTheme(theme) {
  const t = THEMES.includes(theme) ? theme : DEFAULT_THEME;
  try { localStorage.setItem(THEME_KEY, t); } catch (e) { /* โหมดส่วนตัวเขียนไม่ได้ ก็ใช้แค่รอบนี้ */ }
  applyTheme(t);
  listeners.forEach((fn) => fn(t));
}

export function useTheme() {
  const [theme, setLocal] = useState(readTheme);

  useEffect(() => {
    const fn = (t) => setLocal(t);
    listeners.add(fn);
    // เปลี่ยนจากแท็บอื่นก็ให้ตามด้วย
    const onStorage = (e) => {
      if (e.key !== THEME_KEY) return;
      const t = readTheme();
      applyTheme(t);
      setLocal(t);
    };
    window.addEventListener('storage', onStorage);
    return () => {
      listeners.delete(fn);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return { theme, setTheme };
}

export default useTheme;
