// ==========================================
// คอลัมน์การ์ดสถานะที่พับเก็บได้
// ==========================================
//
// ทำไมต้องพับได้
// -------------
// หน้าสถานะวางการ์ดลอยไว้สองมุมบนของแผนที่ บนจอมือถือการ์ดพวกนี้กินพื้นที่
// เกือบครึ่งจอ จนมองไม่เห็นว่ารถวิ่งไปถึงไหนแล้ว ซึ่งเป็นเหตุผลเดียวที่เปิดหน้านี้
//
// พับแล้วยังต้องเห็นของสำคัญ
// -----------------------
// ถ้าพับแล้วหายไปทั้งหมด ผู้ใช้จะต้องกางกลับมาดูทุกครั้งที่สงสัย
// จึงเหลือ "แถบสรุป" ไว้บรรทัดเดียว — เห็นสถานะสำคัญได้โดยไม่บังแผนที่
import React, { useCallback, useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';

/**
 * จำสถานะพับ/กางไว้ในเครื่อง และตั้งค่าเริ่มต้นตามขนาดจอ
 *
 * จอมือถือเริ่มที่ "พับ" เพราะการ์ดบังแผนที่จนใช้งานไม่ได้
 * จอใหญ่เริ่มที่ "กาง" เพราะมีที่เหลือเฟือ
 */
function useCollapsed(storageKey) {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved === '1') return true;
      if (saved === '0') return false;
    } catch (e) { /* โหมดส่วนตัวอ่านไม่ได้ ใช้ค่าตามขนาดจอ */ }
    return typeof window !== 'undefined' && window.innerWidth <= 768;
  });

  const toggle = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try { window.localStorage.setItem(storageKey, next ? '1' : '0'); } catch (e) { /* ไม่ต้องจำก็ได้ */ }
      return next;
    });
  }, [storageKey]);

  return [collapsed, toggle];
}

/**
 * คอลัมน์การ์ดที่พับเก็บได้
 *
 * @param {string} title ชื่อที่โชว์บนหัวแถบ
 * @param {React.ReactNode} icon ไอคอนนำหน้าชื่อ
 * @param {React.ReactNode} summary แถบสรุปที่โชว์ตอนพับ
 * @param {string} storageKey คีย์ที่ใช้จำสถานะพับ/กาง
 * @param {'left'|'right'} side ชิดซ้ายหรือขวา (ใช้จัดแนวและทิศย่อ/ขยาย)
 */
export function StatusColumn({ title, icon, summary, storageKey, side = 'left', children }) {
  const [collapsed, toggle] = useCollapsed(storageKey);

  // กางค้างไว้ตอนหมุนจอเป็นแนวนอน ไม่ต้องบังคับอะไร — ผู้ใช้สั่งเองได้
  useEffect(() => { /* ตั้งใจไม่ทำอะไร เก็บไว้ให้อ่านง่าย */ }, []);

  return (
    <div className={`status-column status-column-${side}${collapsed ? ' is-collapsed' : ''}`}>
      <button
        type="button"
        className={`status-column-head${collapsed ? ' is-collapsed' : ''}`}
        onClick={toggle}
        aria-expanded={!collapsed}
        title={collapsed ? `กาง${title}` : `พับ${title}`}
      >
        <span className="status-column-title">
          {icon}
          <span>{title}</span>
        </span>
        {collapsed && <span className="status-column-summary">{summary}</span>}
        <ChevronDown size={16} className={`status-column-chevron${collapsed ? '' : ' is-open'}`} />
      </button>

      <div className={`status-column-body${collapsed ? ' is-collapsed' : ''}`} aria-hidden={collapsed}>
        <div className="status-column-stack">{children}</div>
      </div>
    </div>
  );
}

export default StatusColumn;
