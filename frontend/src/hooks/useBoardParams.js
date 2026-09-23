// ==========================================
// อ่านค่าพารามิเตอร์จากบอร์ดมาใช้คำนวณเวลาทำงาน
// ==========================================
//
// เก็บค่าล่าสุดไว้ใน localStorage ด้วย เพราะผู้ใช้มักวางแผนภารกิจตอนยังไม่ได้
// ต่อบอร์ด ถ้าไม่จำไว้ หน้าวางแผนจะต้องกลับไปเดาความเร็วเองทุกครั้ง
import { useCallback, useEffect, useState } from 'react';

import * as api from '../lib/api';
import { DEFAULT_PARAMS, TIME_PARAMS } from '../lib/missionTime';

const STORE_KEY = 'gcs.boardParams';

function loadCached() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return data && typeof data.values === 'object' ? data : null;
  } catch (e) {
    return null;
  }
}

export function useBoardParams(pixhawkConnected) {
  const [cached] = useState(loadCached);
  const [values, setValues] = useState(() => cached?.values || null);
  const [readAt, setReadAt] = useState(() => cached?.readAt || null);
  const [busy, setBusy] = useState(false);

  const read = useCallback(async () => {
    setBusy(true);
    try {
      const data = await api.getParams(TIME_PARAMS);
      if (data.status !== 'success') return false;
      // เก็บเฉพาะตัวที่บอร์ดตอบกลับมาจริง ตัวที่ไม่มีในเฟิร์มแวร์จะเป็น null
      const got = {};
      let n = 0;
      TIME_PARAMS.forEach((k) => {
        if (typeof data.values?.[k] === 'number') {
          got[k] = data.values[k];
          n += 1;
        }
      });
      if (n === 0) return false;
      const stamp = new Date().toISOString();
      setValues(got);
      setReadAt(stamp);
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify({ values: got, readAt: stamp }));
      } catch (e) {
        /* โหมดส่วนตัวของเบราว์เซอร์อาจเขียนไม่ได้ */
      }
      return true;
    } catch (e) {
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  // ต่อบอร์ดแล้วอ่านให้อัตโนมัติหนึ่งครั้ง
  useEffect(() => {
    if (pixhawkConnected) read();
  }, [pixhawkConnected, read]);

  return {
    params: values || DEFAULT_PARAMS,
    fromBoard: !!values,
    readAt,
    busy,
    read,
  };
}
