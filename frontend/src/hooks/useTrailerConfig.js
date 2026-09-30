// ==========================================
// ค่าขนาดของพ่วงท้าย + ผลตรวจว่าเส้นทางที่วางไว้รถพ่วงวิ่งได้ไหม
// ==========================================
//
// ขอบเขตของ hook นี้
// ------------------
// จงใจ "ไม่" ยุ่งกับการสร้างเส้นทางเลย  เส้นทางยังมาจาก useMissionPlan +
// pathPlanner ตัวเดิมทั้งหมด เหมือนหน้าวางแผนปกติเป๊ะ ๆ
// hook นี้ทำแค่สองอย่าง
//
//   1. เก็บขนาดพ่วง (จำไว้ใน localStorage วัดครั้งเดียวใช้ตลอด)
//   2. เอาเส้นทางที่ได้ไป "ตรวจ" ว่าขบวนจริงวิ่งได้ไหม แล้วรายงานผล
//
// การตรวจไม่ได้ห้ามอัปโหลด แค่บอกให้รู้ก่อนตัดสินใจ

import { useCallback, useMemo, useState } from 'react';

import { TRAILER_DEFAULTS, trainGeometry, checkTrainCollisions } from '../lib/trailer';

const STORE_KEY = 'gcs.trailerConfig';

/** ค่าที่หน้านี้ให้ผู้ใช้ปรับได้จริง (ที่เหลือใช้ค่าที่วัดไว้) */
export const EDITABLE = [
  { key: 'trailerW', label: 'ความกว้างพ่วง', hint: 'ตัวหลัก — ใช้กำหนดระยะห่างเส้น', step: '0.05' },
  { key: 'trailerL', label: 'ความยาวพ่วง', step: '0.05' },
  { key: 'drawbar', label: 'จุดต่อ → เพลาพ่วง', hint: 'ตัวกำหนดว่าพ่วงตามหลังแค่ไหน', step: '0.05' },
  { key: 'hitchBack', label: 'บอร์ด RTK → จุดต่อพ่วง', step: '0.05' },
  { key: 'axleToRear', label: 'เพลา → ท้ายพ่วง', step: '0.05' },
  { key: 'measuredJackknifeDeg', label: 'มุมพับสูงสุดก่อนชนตัวรถ', hint: 'ดันพ่วงด้วยมือจนชนแล้ววัด', step: '1', unit: '°' },
];

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    const saved = raw ? JSON.parse(raw) : null;
    const out = { ...TRAILER_DEFAULTS };
    if (saved) {
      Object.keys(TRAILER_DEFAULTS).forEach((k) => {
        if (typeof saved[k] === 'number' && Number.isFinite(saved[k])) out[k] = saved[k];
      });
      // ระยะเผื่อสิ่งกีดขวางไม่มีในค่าตั้งต้น (null = ให้ระบบคำนวณเอง)
      if (typeof saved.obstacleClearance === 'number' && Number.isFinite(saved.obstacleClearance)) {
        out.obstacleClearance = saved.obstacleClearance;
      }
      if (typeof saved.routeLeadIn === 'number' && Number.isFinite(saved.routeLeadIn)) {
        out.routeLeadIn = saved.routeLeadIn;
      }
    }
    return out;
  } catch (e) {
    return { ...TRAILER_DEFAULTS };
  }
}

/**
 * เฉพาะ "ขนาดพ่วง" ล้วน ๆ ไม่ต้องมีเส้นทาง
 *
 * แยกออกมาเพราะ App ต้องรู้ความกว้างพ่วง **ก่อน** สร้าง useMissionPlan
 * เพื่อส่งระยะเผื่อรอบสิ่งกีดขวางเข้าไป (ครึ่งกว้างขบวน + 0.3 ม.)
 * ค่าปริยาย 0.5 ม. ของหน้าเดิมเผื่อไว้สำหรับรถเปล่า พอมีพ่วงกว้าง 1.5 ม.
 * ก็ไม่พอ วัดกับเส้นจริงแล้วขบวนเบียดสิ่งกีดขวาง 76 ช่วง
 */
export function useTrailerSize() {
  const [config, setState] = useState(load);

  const setConfig = useCallback((patch) => {
    setState((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(next));
      } catch (e) { /* โหมดส่วนตัวเขียนไม่ได้ */ }
      return next;
    });
  }, []);

  const reset = useCallback(() => setConfig({ ...TRAILER_DEFAULTS }), [setConfig]);
  const geo = useMemo(() => trainGeometry(config), [config]);
  /**
   * ระยะเผื่อรอบสิ่งกีดขวางที่ระบบคำนวณให้
   *
   * ครึ่งความกว้างขบวนอย่างเดียวไม่พอ ตอนเลี้ยวมุมหน้ารถกวาดออกนอกเส้นทาง
   * อีกราว 0.56 ม. เพราะบอร์ด RTK อยู่ห่างจากหน้ารถ 0.7 ม.
   * (วัดกับสนามจริง 33 ก้อน: 1.05 ม. -> ชน 50 ม., 1.31 ม. -> ชน 6 ม.)
   */
  const autoClearance = useMemo(
    () => Math.max(0.3, geo.obstacleClearance ?? (Number(config.trailerW) || 0) / 2 + 0.3),
    [geo, config.trailerW]
  );

  /**
   * ค่าที่ใช้จริง — ถ้าผู้ใช้กรอกเองก็ใช้ค่านั้น ไม่งั้นใช้ค่าที่คำนวณให้
   *
   * ต้องกรอกเองได้ เพราะขนาดรถอาจเปลี่ยนในอนาคต และหน้างานจริงบางที
   * ต้องเผื่อมากกว่าที่เรขาคณิตบอก (พื้นลื่น · GPS แกว่ง · ก้อนที่วาดไม่ตรงของจริง)
   */
  const manual = Number(config.obstacleClearance);
  const usingManual = Number.isFinite(manual) && manual > 0;
  const clearance = usingManual ? Math.max(0.1, manual) : autoClearance;

  /**
   * ระยะที่ให้เดินอ้อม "กว้างกว่า" ระยะตรวจ เพื่อให้มีที่เลี้ยวก่อนถึงก้อน
   *
   * ค่ามากช่วยตอนสิ่งกีดขวางอยู่ห่าง ๆ กัน (จุดแดง 26 -> 7)
   * แต่ถ้าก้อนอยู่ชิดกันมาก การอ้อมกว้างจะไปรวมก้อนเข้าด้วยกันแล้วแย่ลง
   * จึงตั้งต้นที่ 0 แล้วให้ปรับเองตามหน้างาน
   */
  const leadIn = Number.isFinite(Number(config.routeLeadIn)) ? Math.max(0, Number(config.routeLeadIn)) : 0;
  const setLeadIn = useCallback((v) => setConfig({ routeLeadIn: v === '' || v === null ? 0 : Number(v) }), [setConfig]);

  const setClearance = useCallback(
    (v) => setConfig({ obstacleClearance: v === '' || v === null ? null : Number(v) }),
    [setConfig]
  );

  return {
    config, setConfig, reset, geo,
    clearance, autoClearance, usingManual, setClearance,
    leadIn, setLeadIn,
  };
}

export function useTrailerConfig(points, obstacles, boundary, size = null, nav = null) {
  const own = useTrailerSize();
  const {
    config, setConfig, reset, geo, clearance, autoClearance, usingManual, setClearance,
    leadIn, setLeadIn,
  } = size || own;
  const [enabled, setEnabled] = useState(true);

  /**
   * ตรวจเส้นทางที่จะส่งให้รถจริง ด้วยรูปร่างของขบวนทั้งขบวน
   *
   * ตัวตรวจของหน้าเดิม (countObstacleCrossings) ดูแค่ "เส้นกึ่งกลาง"
   * ซึ่งมองไม่เห็นว่าขบวนกว้าง 1.5 ม. เบียดอะไรไปบ้าง
   * ตัวนี้เดินขบวนจริงทีละก้าวแล้วตรวจรูปร่างทุกก้าว
   */
  const check = useMemo(() => {
    if (!enabled || !points || points.length < 2) return null;
    try {
      return checkTrainCollisions(points, geo, {
        obstacles: obstacles || [],
        boundary: boundary && boundary.length >= 3 ? boundary : null,
        step: 0.4,
        maxReports: 8,
        /**
         * ตรวจจากการวิ่งจริงแบบบอร์ด ไม่ใช่กรณีเลวร้ายสุด
         *
         * ตัวเดิม (worst) หมุนอยู่กับที่ทุก waypoint รวมจุดที่บอร์ดวิ่งผ่านเฉย ๆ
         * มุมพับเลยพุ่งขึ้นทุกจุดแล้วถูกนับว่าพับ ทั้งที่ของจริงไม่เกิด
         * ผลคือจุดแดงเต็มแผนที่ในที่ที่ไม่มีปัญหา
         * (วัดกับแปลงจริง แบบแถวขนาน: พับ 192 -> 22 ก้าว · อีกแปลง 40 -> 2)
         */
        drive: 'board',
        nav: nav || undefined,
      });
    } catch (e) {
      console.error('checkTrainCollisions failed', e);
      return null;
    }
  }, [enabled, points, geo, obstacles, boundary, nav]);

  return {
    config, setConfig, reset, geo, check, enabled, setEnabled,
    clearance, autoClearance, usingManual, setClearance,
    leadIn, setLeadIn,
  };
}

export default useTrailerConfig;
