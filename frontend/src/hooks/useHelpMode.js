// ==========================================
// โหมดคำอธิบาย — ซ่อนไว้หลังปุ่ม ! หรือกางไว้ทั้งหมด
// ==========================================
//
// ค่าเริ่มต้นคือ "ซ่อน" เพราะคนที่ใช้ประจำรู้อยู่แล้วว่าแต่ละช่องคืออะไร
// ส่วนคนใหม่หรือคนที่กลับมาใช้หลังหายไปนาน เปิดโหมดกางได้จากหน้าตั้งค่าระบบ
//
// ทำไมต้องมีตัวกระจายข่าวเอง (listeners)
// -------------------------------------
// ค่านี้ถูกอ่านจากหลายสิบจุดทั่วแอป และเปลี่ยนจากหน้าตั้งค่าเพียงที่เดียว
// ถ้าเก็บเป็น state ของแต่ละคอมโพเนนต์ พอสลับค่าแล้วแผงอื่นจะไม่รู้จนกว่าจะรีเฟรช
// (storage event ของเบราว์เซอร์ไม่ยิงให้แท็บที่เขียนเอง จึงต้องกระจายเองในแท็บ)

import { useEffect, useState } from 'react';

const KEY = 'gcs.helpAlways';
const listeners = new Set();

const read = () => {
  try { return localStorage.getItem(KEY) === '1'; } catch (e) { return false; }
};

/** เปลี่ยนโหมด แล้วบอกทุกที่ที่กำลังใช้ค่านี้อยู่ */
export function setHelpAlways(v) {
  try { localStorage.setItem(KEY, v ? '1' : '0'); } catch (e) { /* โหมดส่วนตัวเขียนไม่ได้ */ }
  listeners.forEach((fn) => fn(!!v));
}

export function useHelpMode() {
  const [always, setAlways] = useState(read);

  useEffect(() => {
    const fn = (v) => setAlways(v);
    listeners.add(fn);
    // สลับค่าจากแท็บอื่นก็ให้ตามด้วย
    const onStorage = (e) => { if (e.key === KEY) setAlways(read()); };
    window.addEventListener('storage', onStorage);
    return () => {
      listeners.delete(fn);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return { always, setAlways: setHelpAlways };
}

export default useHelpMode;
